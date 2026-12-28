import './ifcxSaveModule';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, linkSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { withBonsaiWorkWeek } from './ifcBonsaiPin';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { hasOwn, isRecord } from '@/utils/guards';
import { installDeterminism } from './ifcPariteitKern';
import { NEXT_MAJOR_PROFILE, NEXT_MINOR_PROFILE, olderIfcx } from './ifcxProof';
import { loadStore } from './ifcAppRoute';
import { installNodeFileIpc } from './nodeFileIpc';
import { InProcessWorker } from './inProcessSaveWorker';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import {
  binaryExtensions, isReadableFileName, openDialogFilters, parseOpenedFile, readFormatForFile, DOCUMENT_READ_OPTIONS, readsAsBytes,
} from '@/services/formatRegistry';
import { splitDroppedFiles } from '@/services/fileAccess/fileDrop';
import { documentFileFilters, isIfcxName, nameWithFormat } from '@/state/ifcxGuard';
import { computeIfcOutputHere, type IfcOutputCompute } from '@/state/prepareIfcOutput';
import { readIfcx, classifyIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { readOwnPartOfIfcx } from '@/services/ifc/ifcx/ifcxReader';
import { linkedElements } from '@/services/ifc/ifcx/linkedElements';
import { ATTRIBUTE, OPENAEC_SCHEMA_VERSION, OWN_ATTRIBUTE } from '@/services/ifc/ifcx/profile';
import { schemaVersionOf } from '@/services/ifc/ifcx/schemaImport';
import { ifcxSchemaProblems } from '@/services/ifc/ifcx/schemaCheck';
import { materializeHolidays } from '@/engine/calendar/generateCalendarHolidays';
import { isUuidPath, pathOfGlobalId } from '@/services/ifc/ifcx/identityPath';
import type { IfcxEntry } from '@/services/ifc/ifcx/ifcxWriter';
import { shownStart, shownFinish } from '@/utils/taskDates';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { isMultiDocumentImport, type ImportResult } from '@/services/importTypes';
import { payloadFromImport } from '@/state/documentContract';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { documentDataFromImport } from '@/services/documentData';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { readXER } from '@/services/xer/xerReader';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { loadRecovery, clearRecovery } from '@/services/recovery/recoveryStore';
import { flushRecoveryNow, registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import { changedOnDiskShown } from '@/state/openDocumentFor';
import { taskElementLinks, uncheckedModelLinks } from '@/state/taskElementLinks';
import { createSnapshot, documentDataChanged } from '@/state/snapshot';
import { setSiteSaveAsker, resetSiteAskers } from '@/services/fileAccess/siteDialogs';
import { fileToolDeps, realFs } from '@/commands/files';
import { backupTimeOf, createAppBackupService } from '@/services/mcp/backupService';
import { resetPlanOnlyAsker, setPlanOnlyAsker, type PlanOnlyReason } from '@/services/ifc/planOnlyQuestion';
import { resetIfcSchemaAsker, setIfcSchemaAsker } from '@/services/ifc/ifcSchemaQuestion';
import { fixture as maximalFixture } from './ifcRoundtripFixture';
import { execute } from '@/commands/execute';
import { createMcpTransactions } from '@/state/runtime/createMcpTransactions';
import type { FileRef } from '@/services/fileAccess';
import type { Task } from '@/types/task';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen } from './scanNaOpenen';

installDeterminism();
await loadStore();
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES = ['verbouwing-eengezinswoning-kern.ifcx', 'datumgevallen.ifcx'];
const fixture = (name: string) => new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifcx/eigen', name)));
const own = fixture(FIXTURES[0]);
const other = fixture(FIXTURES[1]);
const withModel = fixture('planning-met-model.ifcx');
const facade = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifcx/extern/gevel.ifcx')));
const linkedModel = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifcx/eigen/model.ifcx')));
const dir = mkdtempSync(join(tmpdir(), 'ops-ifcx-app-'));
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const isIfcxText = (data: Uint8Array) => text(data).startsWith('{') && JSON.parse(text(data)).header.ifcxVersion === 'ifcx_alpha';
const isStep = (data: Uint8Array) => text(data).startsWith('ISO-10303-21;');
const bytesAt = (path: string) => new Uint8Array(readFileSync(path));
const assertSameBytes = (actual: Uint8Array, expected: Uint8Array, message = 'bestand gewijzigd') =>
  assert(Buffer.from(actual).equals(Buffer.from(expected)), `${message}: ${Buffer.from(actual).subarray(0, 120).toString()}`);
const IFC_FILTER = { name: 'IFC Files', extensions: ['ifc'] };
const IFCX_FILTER = { name: 'IFCX Files', extensions: ['ifcx'] };
const ownStep = new TextEncoder().encode(writeIFC(buildWriteIFCInput(documentDataFromImport(structuredClone(readIfcx(own))), 'planOnly')));

function assertKeepsTheirs(original: Uint8Array, written: Uint8Array, changedPaths: readonly string[] = []) {
  const before = JSON.parse(text(original)), after = JSON.parse(text(written));
  assert.equal(after.header.id, before.header.id, 'de kop houdt de id van de andere partij');
  for (const entry of before.imports) assert(after.imports.some((other: unknown) => isDeepStrictEqual(other, entry)), 'elke import blijft');
  for (const [name, schema] of Object.entries(before.schemas)) assert.deepEqual(after.schemas[name], schema, `schema ${name} blijft`);
  for (const entry of (before.data as IfcxEntry[]).map(withoutOurLegacyAttributes)) {
    const kept = changedPaths.includes(entry.path) ? (other: IfcxEntry) => other.path === entry.path : (other: IfcxEntry) => keepsAll(entry, other);
    assert((after.data as IfcxEntry[]).some(kept), `${entry.path} houdt elke waarde in het bestand`);
  }
}
const OUR_LEGACY = new Set<string>(Object.values(OWN_ATTRIBUTE.legacy));
function withoutOurLegacyAttributes(entry: IfcxEntry): IfcxEntry {
  if (!entry.attributes) return entry;
  return { ...entry, attributes: Object.fromEntries(Object.entries(entry.attributes).filter(([name]) => !OUR_LEGACY.has(name))) };
}
function keepsAll(theirs: unknown, written: unknown): boolean {
  if (!isRecord(theirs) || !isRecord(written)) return isDeepStrictEqual(theirs, written);
  return Object.entries(theirs).every(([key, value]) => hasOwn(written, key) && keepsAll(value, written[key]));
}

let passed = 0, failed = 0;
const only = process.env.OPS_IFCX_APP_ONLY ? new RegExp(process.env.OPS_IFCX_APP_ONLY) : null;
async function check(name: string, action: () => Promise<void>) {
  if (only && !only.test(name)) return;
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) {
    failed++;
    const shown = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : JSON.stringify(error);
    console.error(`XX ${name}: ${shown.slice(0, 2000)}`);
  }
}

type DialogCall = { defaultPath?: string; filters?: { name: string; extensions: string[] }[] };
function desktop(appDataDir: string = mkdtempSync(join(tmpdir(), 'ops-ifcx-appdata-'))) {
  const ipc = installNodeFileIpc({ appDataDir });
  const win = window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } };
  const invoke = win.__TAURI_INTERNALS__.invoke;
  let answer: string | null = null;
  let after: string | null | undefined;
  const dialogs: DialogCall[] = [];
  win.__TAURI_INTERNALS__.invoke = async (...args) => {
    if (args[0] === 'plugin:dialog|save') {
      dialogs.push(((args[1] ?? {}) as { options?: DialogCall }).options ?? {});
      const chosen = answer;
      if (after !== undefined) { answer = after; after = undefined; }
      return chosen;
    }
    return invoke(...args);
  };
  return { ...ipc, dialogs, choose: (path: string | null, next?: string | null) => { answer = path; after = next; } };
}

function saveWorker(mode: 'auto' | 'none' = 'auto') {
  const workers: InProcessWorker[] = [];
  const client = createIfcSaveWorker({ createWorker: () => {
    if (mode === 'none') return null;
    const w = new InProcessWorker('auto'); workers.push(w); return w;
  } });
  const requests = () => workers.flatMap(w => w.requests);
  return {
    client,
    jobs: () => workers.flatMap(w => w.jobs),
    classified: () => requests().filter(r => 'classify' in r).length,
  };
}
type SaveWorker = ReturnType<typeof saveWorker>;

const workerOf = new WeakMap<object, SaveWorker>();
const appOf = new WeakMap<object, { runtime: { ifcSaveCompute?: IfcOutputCompute; ifcxClassify?: (bytes: Uint8Array) => Promise<'own' | 'foreign' | 'not-ifcx' | 'unreadable'> } }>();
async function newApp(worker: SaveWorker | null = saveWorker(), wrap?: (compute: IfcOutputCompute) => IfcOutputCompute) {
  const { createAppStoreContext } = await loadStore();
  const compute = worker && (wrap ? wrap(worker.client.compute) : worker.client.compute);
  const app = createAppStoreContext(worker ? { ifcSaveCompute: compute!, ifcxClassify: worker.client.classifyIfcx } : {});
  if (worker) workerOf.set(app.store, worker);
  appOf.set(app.store, app);
  return app;
}
type App = Awaited<ReturnType<typeof newApp>>;
type Store = App['store'];
async function openInto(store: Store, path: string) {
  const ref: FileRef = { kind: 'path', path };
  const data = bytesAt(path);
  const opened = readsAsBytes(path, DOCUMENT_READ_OPTIONS) ? { content: '', bytes: data } : { content: text(data) };
  await store.getState().openOpenedFile({ name: basename(path), ...opened, ref });
  await settledAfterOpen(store);
}
async function openApp(path: string, worker?: SaveWorker | null, wrap?: (compute: IfcOutputCompute) => IfcOutputCompute) {
  const app = await newApp(worker === undefined ? saveWorker() : worker, wrap);
  await openInto(app.store, path);
  return app;
}
const openAt = async (path: string, worker?: SaveWorker | null) => (await openApp(path, worker)).store;
const save = (store: Store) => store.getState().saveFileForDocument(store.getState().activeDocumentId);
const autosaveOf = (store: Store) => createFileAutoSaveController({
  getState: store.getState, enabled: () => true,
  compute: appOf.get(store)?.runtime.ifcSaveCompute, classifyIfcx: appOf.get(store)?.runtime.ifcxClassify,
});
const errors = (store: Store) => store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey);
const clearNotices = (store: Store) => store.setState(s => { s.ui.notifications = []; });
function shiftFirstTask(store: Store): string {
  const task = store.getState().tasks.find(t => t.childIds.length === 0 && !t.isMilestone)!;
  store.getState().updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } });
  store.getState().runCPM();
  return task.id;
}
const shown = (tasks: readonly Task[]) => JSON.stringify(tasks.map(t => [t.id,
  t.time.scheduleStart, t.time.scheduleFinish, t.time.earlyStart, t.time.earlyFinish, t.time.lateStart, t.time.lateFinish,
  t.time.scheduleDuration, t.time.totalFloat]));
const mcpContext = (app: App) => ({
  by: 'assistant' as const, connectionMode: 'app' as const,
  app, transactions: createMcpTransactions(app), expectedDocId: app.store.getState().activeDocumentId,
  paused: false, readOnly: false, ensureBackup: async () => null, markDuplicateBorn: () => {},
});
async function exportViaMcp(app: App, path: string) {
  const getFs = fileToolDeps.getFs;
  fileToolDeps.getFs = async () => ({ ...await realFs(), homeDir: async () => dir });
  try { return await execute('file.export', { path, overwrite: true }, mcpContext(app)); }
  finally { fileToolDeps.getFs = getFs; }
}
async function recoverInto(store: Store): Promise<Store> {
  await clearRecovery();
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    const s = store.getState();
    await runRecoveryTick(tracker, s.activeDocumentId,
      s.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload)));
  });
  try { await flushRecoveryNow(); } finally { unregister(); }
  const loaded = await loadRecovery();
  assert.deepEqual(loaded.docs.map(doc => doc.id), store.getState().getOpenDocumentPayloads().map(doc => doc.id));
  const restored = (await newApp()).store;
  const inputs = [];
  for (const doc of loaded.docs) inputs.push(await readRecoveryDocument(doc, loaded.archives));
  assert.equal(restored.getState().restoreDocuments(inputs, loaded.activeDocumentId).skippedIds.length, 0);
  return restored;
}

await check('leesopties, filters, slepen en de schrijftaak: IFCX staat er altijd bij; één naamregel (ifcx zonder punt is geen IFCX)', async () => {
  assert.deepEqual(DOCUMENT_READ_OPTIONS, { ifcBytes: true });
  assert.deepEqual(openDialogFilters()[0].extensions, ['ifc', 'ifcx', 'csv', 'xml', 'mpp', 'xer']);
  assert(openDialogFilters().some(f => f.name === 'IFCX Files'));
  assert.deepEqual(binaryExtensions(DOCUMENT_READ_OPTIONS), ['ifc', 'ifcx', 'mpp', 'xer']);
  assert.equal(isReadableFileName('plan.IFCX'), true);
  assert.equal(readFormatForFile('plan.ifcx').id, 'ifcx');
  assert.equal(readFormatForFile('plan.ifcx').canBeSaveTarget, true);
  for (const name of ['ifcx', '/map/ifcx', 'IFCX']) {
    assert.equal(isIfcxName(name), false, `${name} is geen IFCX-naam`);
    assert.equal(readFormatForFile(name).id, 'ifc', `de registry volgt dezelfde regel voor ${name}`);
    assert.equal(isReadableFileName(name), false);
  }
  assert.deepEqual(documentFileFilters('ifc'), [{ name: 'IFC Files', extensions: ['ifc'] }]);
  assert.deepEqual(documentFileFilters('ifcx'), [{ name: 'IFCX Files', extensions: ['ifcx'] }]);
  const split = splitDroppedFiles([{ name: 'plan.ifcx', read: async () => { throw new Error('niet lezen'); } }]);
  assert.deepEqual(split.refused, []);
  assert.deepEqual(split.openable.map(f => f.name), ['plan.ifcx']);
  assert.equal(nameWithFormat('plan.ifcx', 'ifc'), 'plan.ifc');
  assert.equal(nameWithFormat('plan.ifc', 'ifcx'), 'plan.ifcx');
  assert.equal(nameWithFormat('plan', 'ifcx'), 'plan.ifcx');
  assert.equal(nameWithFormat('plan.ifc', 'ifc'), 'plan.ifc');
});

await check('een onbekende IFCX-versie meldt ifcx.open.unsupportedVersion; een nieuwer profiel ifcx.open.newer (#804)', async () => {
  const versionDoc = JSON.parse(text(own));
  versionDoc.header.ifcxVersion = 'ifcx_beta';
  const versionPath = join(dir, 'andere-versie.ifcx');
  writeFileSync(versionPath, JSON.stringify(versionDoc));
  const versionStore = await openAt(versionPath);
  assert.deepEqual(errors(versionStore), ['ifcx.open.unsupportedVersion']);

  const profileDoc = JSON.parse(text(own));
  const documentEntry = profileDoc.data.find((entry: { attributes?: Record<string, unknown> }) => entry.attributes?.[ATTRIBUTE.oneFactDocument]);
  const profilePath = join(dir, 'nieuwer-profiel.ifcx');
  for (const future of [NEXT_MINOR_PROFILE, NEXT_MAJOR_PROFILE]) {
    documentEntry.attributes[ATTRIBUTE.oneFactDocument].formatVersion = future;
    writeFileSync(profilePath, JSON.stringify(profileDoc));
    assert.deepEqual(errors(await openAt(profilePath)), ['ifcx.open.newer']);
  }
});

await check('modelbron openen, de planning in hetzelfde bestand opslaan en heropenen', async () => {
  const ipc = desktop();
  try {
    const model = facade;
    const path = join(dir, 'gevel.ifcx');
    writeFileSync(path, model);
    const store = await openAt(path);
    assert.deepEqual(errors(store), []);
    assert.equal(store.getState().tasks.length, 0);
    assert.equal(store.getState().filePath, path);
    assert.equal(store.getState().ifcxReferences?.modelSource, undefined);
    assert.equal(store.getState().documents.length, 1);
    assert(store.getState().ui.notifications.some(n => n.messageKey === 'ifcx.model.opened'));
    assert.equal(await save(store), true);
    assertSameBytes(bytesAt(path), model, 'opslaan zonder wijziging laat het bestand bytegelijk');
    const id = store.getState().addTask({ name: 'Gevel plaatsen' });
    clearNotices(store);
    assert.equal(await save(store), true);
    assert.deepEqual(ipc.dialogs, []);
    assert.equal(store.getState().filePath, path);
    assertKeepsTheirs(model, bytesAt(path));
    assert.equal(readOwnPartOfIfcx(text(bytesAt(path))).planning.tasks.find(t => t.id === id)?.name, 'Gevel plaatsen');
    const reopened = await openAt(path);
    assert.deepEqual(errors(reopened), []);
    assert.equal(reopened.getState().filePath, path);
    const jobs = workerOf.get(store)!.jobs();
    for (const job of jobs) {
      assert.equal(job.kind, 'writer');
      assert(!('ifcxModel' in job.input) && !('ifcxReferences' in job.input) && !('fileHandle' in job.input));
    }
    assert.equal(reopened.getState().tasks.find(t => t.id === id)?.name, 'Gevel plaatsen');
    reopened.getState().updateTask(id, { name: 'Gevel gereed' });
    assert.equal(await save(reopened), true);
    assert.equal(readOwnPartOfIfcx(text(bytesAt(path))).planning.tasks.find(t => t.id === id)?.name, 'Gevel gereed');
    assertKeepsTheirs(model, bytesAt(path));
    const ownFile = bytesAt(path);
    const otherTab = reopened.getState().activeDocumentId;
    reopened.getState().newDocument();
    assert.equal(await reopened.getState().foreignTargetCheck(null)({ kind: 'path', path }), true);
    const alias = join(dir, 'alias-gevel.csv');
    symlinkSync(path, alias);
    assert.equal(await reopened.getState().foreignTargetCheck(null)({ kind: 'path', path: alias }), true);
    ipc.choose(alias);
    await reopened.getState().exportAs('csv');
    assertSameBytes(bytesAt(path), ownFile);
    const hardlink = join(dir, 'gevel-hardlink.csv');
    linkSync(path, hardlink);
    ipc.faults.noIdentity = true;
    try {
      ipc.choose(hardlink);
      await reopened.getState().exportAs('csv');
      assertSameBytes(bytesAt(path), ownFile);
    } finally { ipc.faults.noIdentity = false; }
    ipc.choose(path);
    await reopened.getState().exportAs('csv');
    assertSameBytes(bytesAt(path), ownFile);
    reopened.getState().switchDocument(otherTab);
    clearNotices(reopened);
    ipc.choose(path);
    await reopened.getState().saveFileAs();
    assert.deepEqual(errors(reopened), ['notifications.ifcForeignTargetSave']);
    assertSameBytes(bytesAt(path), ownFile);
    const mixed = JSON.parse(text(model));
    mixed.data.push({ path: 'taak', attributes: { 'openaec::planning::activity': {} } });
    const mixedPath = join(dir, 'gemengd.ifcx');
    writeFileSync(mixedPath, JSON.stringify(mixed));
    assert.equal((await openAt(mixedPath)).getState().tasks.length, 1);
    const unknown = { path: 'weer', attributes: { 'openaec::planning::weather': {} } };
    mixed.data = [...mixed.data.slice(0, -1), unknown];
    writeFileSync(mixedPath, JSON.stringify(mixed));
    const unknownWithModel = await openAt(mixedPath);
    assert.equal(unknownWithModel.getState().tasks.length, 0);
    assert(unknownWithModel.getState().ui.notifications.find(n => n.messageKey === 'ifcx.model.opened')
      ?.detailLines?.some(line => line.messageKey === 'ifcx.import.noTasks'));
    mixed.data = [unknown];
    writeFileSync(mixedPath, JSON.stringify(mixed));
    const unknownAlone = await openAt(mixedPath);
    assert.deepEqual(errors(unknownAlone), [], 'zonder model en zonder planning opent een lege planning in het bestand');
    assert.equal(unknownAlone.getState().tasks.length, 0);
    assert.match(JSON.stringify(unknownAlone.getState().ui.notifications.find(n => n.messageKey === 'ifcx.model.opened')?.detailLines),
      /openaec::planning::weather/);
  } finally { ipc.dispose(); }
});

function foreignFile(name: string) {
  const bytes = bytesAt(join(root, 'tests/fixtures/ifcx/planningsimport', name + '.ifcx'));
  const folder = mkdtempSync(join(dir, 'import-'));
  const path = join(folder, name + '.ifcx');
  writeFileSync(path, bytes);
  return { path, bytes };
}
const ownPlanningAt = (path: string) => readOwnPartOfIfcx(text(bytesAt(path))).planning;

await check('vreemde planning zonder bewerking: Ctrl+S laat het bestand bytegelijk en schrijft na een relatiewijziging de herberekende datum erin', async () => {
  const ipc = desktop();
  try {
    const { path, bytes } = foreignFile('werkpakketten');
    const store = await openAt(path);
    assert.equal(store.getState().filePath, path);
    assert.equal(await save(store), true);
    assert.deepEqual(ipc.dialogs, []);
    assertSameBytes(bytesAt(path), bytes, 'opslaan zonder wijziging laat de bron bytegelijk');
    const reopened = await openAt(path);
    const dates = (s: Store) => s.getState().tasks.map(t => [t.id, t.name, shownStart(t), shownFinish(t), t.parentId, ...t.childIds]);
    assert.deepEqual(dates(reopened), dates(store));

    const planning = reopened.getState();
    assert.equal(planning.ui.autoCalcCPM, false);
    const first = planning.addTask({ name: 'Bekisten' });
    const second = planning.addTask({ name: 'Ontkisten' });
    const relation = planning.addSequence({ predecessorId: first, successorId: second, type: 'FINISH_START', lagDays: 0 });
    assert(relation);
    planning.runCPM();
    const successorStart = (tasks: readonly Task[]) => shownStart(tasks.find(task => task.id === second)!);
    const beforeLag = successorStart(reopened.getState().tasks);
    assert.equal(planning.updateSequence(relation, { lagDays: 4 }), true);
    assert.equal(reopened.getState().scheduleStale, true);
    assert.equal(await save(reopened), true);
    assertKeepsTheirs(bytes, bytesAt(path));
    assert.equal(successorStart(ownPlanningAt(path).tasks), beforeLag);
    const calculated = await openAt(path);
    const shifted = successorStart(calculated.getState().tasks);
    assert(shifted > beforeLag, `De opvolger moet na heropenen verschuiven vanaf ${beforeLag}, getoond ${shifted}`);
    assert.equal(await save(calculated), true);
    const current = bytesAt(path);
    assert.equal(successorStart(ownPlanningAt(path).tasks), shifted, 'Ctrl+S schrijft de verschoven start uit de Gantt');
    assert.equal(await save(calculated), true);
    assertSameBytes(bytesAt(path), current);
    assert.deepEqual(ipc.dialogs, []);
  } finally { ipc.dispose(); }
});

await check('vreemde planning zonder model: datums, hiërarchie en bronpaden bij bewerken, opslaan en heropenen', async () => {
  const ipc = desktop();
  try {
    const { path, bytes } = foreignFile('werkpakketten');
    const store = await openAt(path);
    assert.deepEqual(errors(store), []);
    const [parent, first, second] = store.getState().tasks;
    const dates = (s: Store) => s.getState().tasks.slice(0, 3).map(t => [shownStart(t), shownFinish(t)]);
    const windows = dates(store);
    assert.deepEqual(windows, [['2027-03-06T00:00', '2027-03-11T00:00'], ['2027-03-06T00:00', '2027-03-08T00:00'], ['2027-03-08T00:00', '2027-03-11T00:00']]);
    const hierarchy = (s: Store) => {
      const [head, a, b] = s.getState().tasks;
      assert.deepEqual(head.childIds, [first.id, second.id]);
      assert.deepEqual([a.parentId, b.parentId], [parent.id, parent.id]);
      const [relation] = s.getState().sequences;
      assert.deepEqual([relation.predecessorId, relation.successorId, relation.lagMinutes], [a.id, b.id, -30]);
    };
    hierarchy(store);
    assert.equal(store.getState().fileFormat, 'ifcx');
    assert.equal(store.getState().filePath, path);
    const tab = store.getState().activeDocumentId;
    store.getState().newDocument();
    store.getState().switchDocument(tab);
    store.getState().deleteTask(first.id);
    store.getState().undo();
    assert.deepEqual(dates(store), windows);
    store.getState().updateTask(first.id, { name: 'Stellen noordzijde' });
    const added = store.getState().addTask({ name: 'Opleveren' });
    store.getState().runCPM();
    assert.equal(await save(store), true, JSON.stringify(store.getState().ui.notifications));
    assert.deepEqual(ipc.dialogs, []);
    const saved = bytesAt(path);
    assertKeepsTheirs(bytes, saved, ['/planning/work-1']);
    const data: IfcxEntry[] = JSON.parse(text(saved)).data;
    assert.equal(data.find(e => e.path === '/planning/work-1')?.attributes[ATTRIBUTE.activity]?.name, 'Stellen noordzijde');
    assert(isUuidPath(data.find(e => e.attributes[ATTRIBUTE.activity]?.name === 'Opleveren')!.path));
    const reopened = await openAt(path);
    assert.deepEqual(errors(reopened), []);
    assert.equal(reopened.getState().ifcxReferences?.modelSource, undefined);
    assert.deepEqual(dates(reopened), windows);
    hierarchy(reopened);
    assert.equal(reopened.getState().tasks.find(t => t.id === added)?.name, 'Opleveren');
    assert.equal(await save(reopened), true);
    assertSameBytes(bytesAt(path), saved);
    reopened.getState().updateTask(first.id, { name: 'Stellen zuidzijde' });
    assert.equal(await save(reopened), true);
    const updated: IfcxEntry[] = JSON.parse(text(bytesAt(path))).data;
    assert.equal(updated.find(e => e.path === '/planning/work-1')?.attributes[ATTRIBUTE.activity]?.name, 'Stellen zuidzijde');
    assert.deepEqual(updated.map(e => e.path), data.map(e => e.path));
  } finally { ipc.dispose(); }
});

await check('vreemde planning met model: muur en alle planningsobjecten houden hun bronpad', async () => {
  const ipc = desktop();
  try {
    const { path, bytes } = foreignFile('gevel');
    const store = await openAt(path);
    assert.deepEqual(errors(store), []);
    assert.ok(!store.getState().ui.notifications.some(n => n.messageKey === 'notifications.ifcPlanningRepaired'));
    const wall = store.getState().tasks[0];
    const notice = store.getState().ui.notifications.find(n => n.messageKey === 'ifcx.import.opened');
    assert.deepEqual(notice?.detailLines?.find(l => l.messageKey === 'ifcx.import.workplans')?.params, { total: 1, paths: '/ander' });
    assert.match(String(notice?.detailLines?.find(l => l.messageKey === 'ifcx.import.leftBehind')?.params?.items), /inspects \(×1\)/);
    const linked = (s: Store) => assert.deepEqual(taskElementLinks(s.getState(), wall.id),
      [{ direction: 'output', target: '/bouw/Muur-01', found: true }]);
    const checkPlanning = (s: Store) => {
      const { tasks, calendar, calendars, resources, assignments, baselines } = s.getState();
      assert.equal(calendar.name, 'Ploegweek');
      const taskCalendarId = tasks.find(t => t.id === wall.id)?.calendarId;
      assert.equal(calendars.find(c => c.id === taskCalendarId)?.name, 'Algemene week');
      assert.equal(resources[0].name, 'Metselaars');
      assert.deepEqual(assignments.map(a => [a.taskId, a.resourceId, a.unitsPerDay]), [[wall.id, resources[0].id, 0.5]]);
      assert.deepEqual(baselines.map(b => b.name), ['Contract']);
      linked(s);
    };
    checkPlanning(store);
    store.getState().updateTask(wall.id, { name: 'Buitenmuur metselen' });
    assert.equal(await save(store), true, JSON.stringify(store.getState().ui.notifications));
    assert.deepEqual(ipc.dialogs, []);
    const saved = bytesAt(path);
    const data: IfcxEntry[] = JSON.parse(text(saved)).data;
    assertKeepsTheirs(bytes, saved, data.filter(e => e.attributes[ATTRIBUTE.activity]?.name === 'Buitenmuur metselen').map(e => e.path));
    const reopened = await openAt(path);
    checkPlanning(reopened);
    assert.equal(reopened.getState().tasks.find(t => t.id === wall.id)?.name, 'Buitenmuur metselen');
    assert.equal(await save(reopened), true);
    assertSameBytes(bytesAt(path), saved);
    const remaining = store.getState().tasks.find(task => task.name === 'Afwerken')!;
    const key = `task:${remaining.id}`;
    reopened.getState().deleteTask(wall.id);
    assert.equal(await save(reopened), true);
    const afterDelete = (await openAt(path)).getState();
    assert.equal(afterDelete.ifcGlobalIds![key], store.getState().ifcGlobalIds![key]);
    assert.equal(afterDelete.tasks.some(task => task.id === wall.id), false);
    assert.equal(afterDelete.ifcxReferences?.sourcePaths?.[afterDelete.ifcGlobalIds![key]], wall.id);
  } finally { ipc.dispose(); }
});


await check('vreemde planning met model na crashherstel: Ctrl+S schrijft in hetzelfde bestand en houdt de paden van inzet en nulmeting', async () => {
  const ipc = desktop();
  try {
    const { path, bytes } = foreignFile('gevel');
    const store = await openAt(path);
    const wall = store.getState().tasks.find(task => task.name === 'Metselen')!;
    store.getState().updateTask(wall.id, { name: 'Buitenmuur metselen' });
    const restored = await recoverInto(store);
    assert.equal(restored.getState().filePath, path);
    assert.equal(await save(restored), true);
    assert.deepEqual(ipc.dialogs, []);
    const reopened = await openAt(path);
    const { assignments, baselines, ifcxReferences, ifcGlobalIds, tasks } = reopened.getState();
    assert.equal(tasks.find(task => task.id === wall.id)?.name, 'Buitenmuur metselen');
    assert.deepEqual([
      ifcxReferences?.sourcePaths?.[ifcGlobalIds![`asgn:${assignments[0].id}`]],
      ifcxReferences?.sourcePaths?.[ifcGlobalIds![`bl:${baselines[0].id}`]],
    ], ['/inzet', '/nulmeting']);
    assert.equal(JSON.parse(text(bytesAt(path))).header.id, JSON.parse(text(bytes)).header.id);
  } finally { ipc.dispose(); }
});

await check('vreemde planning met uitbreidingen: de melding vóór opslaan noemt de namen en aantallen', async () => {
  const { path, bytes } = foreignFile('uitbreidingen');
  const store = await openAt(path);
  const notice = store.getState().ui.notifications.find(n => n.messageKey === 'ifcx.import.opened');
  assert.equal(notice?.sticky, true);
  assert.deepEqual(notice?.detailLines, [
    { messageKey: 'ifcx.import.origin', params: { origin: 'Planbureau · urn:voorbeeld:uitbreidingen' } },
    { messageKey: 'ifcx.import.leftBehind', params: { file: basename(path),
      items: 'openaec::planning::weather (×2), openaec::planning::activity.predecessor (×2)' } },
  ]);
  assertSameBytes(bytesAt(path), bytes);
});

await check('vreemde planning met gewijzigde datums: twee taken zijn omgezet naar handmatig', async () => {
  const { path } = foreignFile('precieze-taken');
  const store = await openAt(path);
  assert.equal(store.getState().recordedDates, null);
  assert.deepEqual(store.getState().ui.notifications.find(n => n.messageKey === 'ifcx.import.opened')?.detailLines,
    [{ messageKey: 'ifcx.import.manual', params: { total: 2 } }]);
});

await check('vreemde planning met alleen de oude attribuutnaam of een ongeldig bekend veld: reden bij openen', async () => {
  const old = await openAt(foreignFile('oud-attribuut').path);
  assert.deepEqual(errors(old), []);
  assert.equal(old.getState().tasks.length, 0);
  assert(old.getState().ui.notifications.some(n => n.messageKey === 'ifcx.model.opened'), 'een lege planning in het bestand, met wat er achterblijft');
  const invalid = await openAt(foreignFile('ongeldig-veld').path);
  assert.deepEqual(errors(invalid), ['ifcx.open.invalid']);
  assert.match(invalid.getState().ui.notifications.find(n => n.severity === 'error')?.detail ?? '', /\/planning\/work-0 openaec::planning::activity start/);
});

await check('modelkoppelingen bij het heropenen met een gelijk, gewijzigd of ontbrekend buurmodel', async () => {
  const model = linkedModel;
  const original = readIfcx(withModel);
  assert.equal(original.modelSource?.sha256, hash(model));
  const id = original.tasks[0].id;
  for (const status of ['gelijk', 'gewijzigd', 'ontbreekt', 'geen leesrecht', 'eigen naam', 'alias van planning']) {
    const ipc = desktop();
    try {
      const folder = mkdtempSync(join(dir, status));
      const path = join(folder, 'model.ifcx');
      const plan = status === 'eigen naam' ? path : join(folder, 'planning-met-model.ifcx');
      if (status === 'gelijk' || status === 'geen leesrecht') writeFileSync(path, model);
      if (status === 'geen leesrecht') ipc.faults.onCall = (command, candidate) => {
        if (candidate === path && (command === 'plugin:fs|read_file' || command === 'plugin:fs|stat')) throw new Error('Geen leesrecht');
      };
      if (status === 'gewijzigd') {
        const changed = JSON.parse(text(model));
        changed.data.pop();
        writeFileSync(path, JSON.stringify(changed));
      }
      writeFileSync(plan, withModel);
      if (status === 'alias van planning') symlinkSync(plan, path);
      const store = await openAt(plan);
      assert.deepEqual(errors(store), []);
      assert.deepEqual(store.getState().ifcxReferences?.modelSource, original.modelSource);
      assert.equal(uncheckedModelLinks(store.getState()), status !== 'gelijk');
      const links = () => taskElementLinks(store.getState(), id);
      const before = createSnapshot(store.getState());
      const removed = { ...before, ifcxReferences: { ...before.ifcxReferences, elementLinks: new Map() } };
      assert.equal(documentDataChanged(before, removed), true);
      assert.deepEqual(links()?.map(link => [link.target, link.found]), [
        ['e671b834-a918-42c4-9901-000000000001', status === 'gelijk'], ['/gevel/Raam-02', false],
      ]);
      const notices = store.getState().ui.notifications.filter(n => n.messageKey === 'ifcx.model.unchecked');
      assert.deepEqual(notices.map(n => n.params?.file), status === 'gelijk' ? [] : ['model.ifcx']);
      if (status === 'gelijk') {
        const tab = store.getState().activeDocumentId;
        store.getState().updateTask(id, { name: 'Nog niet opgeslagen' });
        for (const changed of [true, false]) {
          writeFileSync(path, changed ? text(model) + ' ' : model);
          await openInto(store, plan);
          assert.equal(store.getState().activeDocumentId, tab);
          assert.equal(store.getState().tasks.find(t => t.id === id)?.name, 'Nog niet opgeslagen');
          assert.equal(links()?.[0].found, !changed);
        }
      }
      store.getState().deleteTask(id);
      store.getState().undo();
      assert.equal(links()?.length, 2);
      const tab = store.getState().activeDocumentId;
      store.getState().newDocument();
      store.getState().switchDocument(tab);
      assert.equal(links()?.[0].found, status === 'gelijk');
      const edited = shiftFirstTask(store);
      store.getState().setAutoSaveToFile(true);
      await autosaveOf(store).flush();
      const automatic = readIfcx(bytesAt(plan));
      assert.deepEqual(automatic.modelSource, original.modelSource);
      assert.deepEqual(linkedElements(automatic), original.elementLinks);
      assert.equal(automatic.tasks.find(task => task.id === edited)?.time.scheduleDuration,
        store.getState().tasks.find(task => task.id === edited)!.time.scheduleDuration);
      assert.equal(workerOf.get(store)!.jobs().length, 1);
      assert.equal(await save(store), true, `Ctrl+S schrijft de eigen planning bij ${status}`);
      const written = readIfcx(bytesAt(plan));
      assert.equal(written.tasks.find(task => task.id === edited)?.time.scheduleDuration,
        store.getState().tasks.find(task => task.id === edited)!.time.scheduleDuration);
      assert.deepEqual(written.modelSource, original.modelSource);
      assert.deepEqual(linkedElements(written), original.elementLinks);
      const recovery = await recoverInto(store);
      assert.equal(recovery.getState().filePath, plan);
      assert.deepEqual(recovery.getState().ifcxReferences, store.getState().ifcxReferences);
      assert.equal(uncheckedModelLinks(recovery.getState()), status !== 'gelijk');
      const reopened = await openAt(plan);
      assert.equal(await save(reopened), true);
      assert.deepEqual(linkedElements(readIfcx(bytesAt(plan))), original.elementLinks);
      assert.deepEqual(readIfcx(bytesAt(plan)).modelSource, original.modelSource);
      if (status === 'gelijk') {
        assertSameBytes(bytesAt(path), model);
        const step = join(folder, 'omgezet.ifc');
        ipc.choose(step);
        const beforeExport = bytesAt(plan);
        const exported = await reopened.getState().exportAs('ifc');
        assert(exported.ok && !exported.cancelled);
        assert(isStep(bytesAt(step)));
        const lossNotices = (store: typeof reopened) => store.getState().ui.notifications.filter(n => n.messageKey === 'ifcx.model.ifcExportLoss').length;
        assert.equal(lossNotices(reopened), 1);
        assertSameBytes(bytesAt(plan), beforeExport);
        const plain = await openAt(step);
        assert.equal(plain.getState().ifcxReferences, null);
        const copy = join(folder, 'kopie.ifc');
        ipc.choose(copy);
        const exportedPlain = await plain.getState().exportAs('ifc');
        assert(exportedPlain.ok && !exportedPlain.cancelled);
        assert(isStep(bytesAt(copy)));
        const pooledCopy = join(folder, 'kopie-met-bibliotheek.ifc'), plainLibrary = join(folder, 'kopie-bibliotheek.ifc');
        plain.getState().setProject({ companyId: plain.getState().seedDemoLibrary(), companyName: 'Proefbedrijf' });
        ipc.choose(pooledCopy, plainLibrary);
        const pooledPlain = await plain.getState().exportProjectWithPool();
        assert(pooledPlain.ok && !pooledPlain.cancelled);
        assert(isStep(bytesAt(pooledCopy)) && existsSync(plainLibrary));
        assert.equal(lossNotices(plain), 0);
        reopened.getState().setProject({ companyId: reopened.getState().seedDemoLibrary(), companyName: 'Proefbedrijf' });
        const libraryFile = join(folder, 'bibliotheek.ifc');
        for (const [name, library] of [['bibliotheek-geannuleerd.ifc', null], ['met-bibliotheek.ifc', libraryFile]] as const) {
          clearNotices(reopened);
          const pooledStep = join(folder, name);
          ipc.choose(pooledStep, library);
          const pooled = await reopened.getState().exportProjectWithPool();
          assert(pooled.ok && !!pooled.cancelled === (library === null));
          assert(isStep(bytesAt(pooledStep)));
          assert.equal(existsSync(libraryFile), library !== null);
          assert.equal(lossNotices(reopened), 1);
          assertSameBytes(bytesAt(plan), beforeExport);
          assertSameBytes(bytesAt(path), model);
        }
      }
    } finally { ipc.dispose(); }
  }
});

await check('modelplanning opslaan als IFC: annuleren, omzetten, bewerken en ongedaan maken', async () => {
  const ipc = desktop();
  const reasons: PlanOnlyReason[] = [];
  let yes = false;
  setPlanOnlyAsker(async reason => { reasons.push(reason); return yes; });
  try {
    const folder = mkdtempSync(join(dir, 'opslaan-als-ifc-'));
    const plan = join(folder, 'planning-met-model.ifcx'), model = join(folder, 'model.ifcx');
    const linked = readIfcx(withModel);
    const guid = linked.ifcGlobalIds![`task:${linked.tasks[0].id}`];
    const sourced = new TextEncoder().encode(writeIfcx({ ...linked, sourcePaths: { [guid]: '/planning/Wall-finishes' } }));
    writeFileSync(plan, sourced);
    writeFileSync(model, linkedModel);
    const alias = join(folder, 'modelalias.ifc');
    symlinkSync(model, alias);
    const planAlias = join(folder, 'planningalias.ifc');
    symlinkSync(plan, planAlias);
    for (const schema of ['IFC4X3_ADD2', 'IFC4'] as const) {
      const app = await openApp(plan);
      const { store } = app;
      const target = join(folder, `planning-${schema}.ifc`);
      const id = store.getState().tasks[0].id;
      const refs = store.getState().ifcxReferences;
      assert(refs?.modelSource && linkedElements(refs)?.get(id)?.length);
      assert.equal(refs.sourcePaths?.[guid], '/planning/Wall-finishes');
      if (schema === 'IFC4') store.getState().applyProjectInfo({ ifcSchema: schema }, undefined);
      assert.equal(store.getState().project.ifcSchema, schema);
      store.getState().updateTask(id, { name: 'Gecontroleerde planning' });
      const before = store.getState().getOpenDocumentPayloads();
      reasons.length = 0;
      yes = false;
      ipc.choose(target);
      await store.getState().saveFileAs();
      assert.equal(existsSync(target), false, 'Annuleren schrijft geen STEP-bestand');
      assert.deepEqual(reasons, ['ifcxModelSaveAsIfc'], 'één omzetvraag vóór het schrijven');
      assert.deepEqual(store.getState().getOpenDocumentPayloads(), before);
      assert.deepEqual(errors(store), []);
      assertSameBytes(bytesAt(plan), sourced);
      assertSameBytes(bytesAt(model), linkedModel);

      yes = true;
      ipc.choose(alias);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), ['notifications.ifcForeignTargetSave']);
      assert.equal(store.getState().filePath, plan);
      assertSameBytes(bytesAt(model), linkedModel);
      clearNotices(store);
      ipc.choose(planAlias);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), ['notifications.ifcForeignTargetOpenInTab']);
      assertSameBytes(bytesAt(plan), sourced);
      clearNotices(store);
      reasons.length = 0;
      if (schema === 'IFC4') writeFileSync(target, ownStep);
      ipc.choose(target);
      await store.getState().saveFileAs();
      const step = bytesAt(target);
      assert(isStep(step) && text(step).includes(`FILE_SCHEMA(('${schema}'));`));
      assert.equal(store.getState().filePath, target);
      assert.equal(store.getState().fileFormat, 'ifc');
      assert.equal(store.getState().ifcxReferences, null);
      assert.equal(store.getState().isDirty, false);
      const reopened = await openAt(target);
      assert.deepEqual(errors(reopened), []);
      assert.equal(reopened.getState().ifcxReferences, null);
      assert.deepEqual(reopened.getState().tasks.map(t => [t.id, t.name]), store.getState().tasks.map(t => [t.id, t.name]));
      store.getState().updateTask(id, { name: 'Na de omzetting' });
      assert.equal(await save(store), true);
      const edited = bytesAt(target);
      assert.equal(readIFC(text(edited)).tasks.find(t => t.id === id)?.name, 'Na de omzetting');
      assert.deepEqual(reasons, ['ifcxModelSaveAsIfc']);
      assert.deepEqual(errors(store), []);
      store.getState().undo();
      store.getState().undo();
      assert.deepEqual(store.getState().ifcxReferences, refs);
      assert.equal(store.getState().fileFormat, 'ifc');
      const service = createAppBackupService(app, { autoBackupEnabled: async () => true });
      for (const backup of [await service.makeManualBackup(), await service.ensureBackup(store.getState().activeDocumentId)]) {
        assert(backup && backup.endsWith('.ifcx') && backupTimeOf(basename(backup)) !== null);
        const copy = readIfcx(bytesAt(backup));
        assert.deepEqual(copy.modelSource, refs.modelSource);
        assert.deepEqual(linkedElements(copy), linkedElements(refs));
        assert.deepEqual(copy.sourcePaths, refs.sourcePaths);
      }
      assert.equal(store.getState().filePath, target);
      assert.equal(await save(store), false);
      assert.deepEqual(errors(store), ['ifcx.model.saveAsIfc']);
      assertSameBytes(bytesAt(target), edited);
      assertSameBytes(bytesAt(plan), sourced);
      assertSameBytes(bytesAt(model), linkedModel);
      const restored = join(folder, `met-koppelingen-${schema}.ifcx`);
      ipc.choose(restored);
      await store.getState().saveFileAs();
      assert.deepEqual(linkedElements(readIfcx(bytesAt(restored))), linkedElements(refs));
      assert.deepEqual(readIfcx(bytesAt(restored)).modelSource, refs.modelSource);
      assert.deepEqual(reasons, ['ifcxModelSaveAsIfc']);
    }
    const linksOnly = join(folder, 'alleen-koppelingen.ifcx');
    const original = readIfcx(withModel);
    writeFileSync(linksOnly, writeIfcx({ ...buildWriteIFCInput(documentDataFromImport(original), 'merge'), elementLinks: original.elementLinks }));
    const app = await openApp(linksOnly);
    assert.equal(app.store.getState().ifcxReferences?.modelSource, undefined);
    const exported = join(folder, 'koppelingen-export.ifc');
    ipc.choose(exported);
    const result = await app.store.getState().exportAs('ifc');
    assert(result.ok && !result.cancelled && isStep(bytesAt(exported)));
    assert(app.store.getState().ui.notifications.some(n => n.messageKey === 'ifcx.model.ifcExportLoss'));
    const viaMcp = await exportViaMcp(app, join(folder, 'mcp-export.ifc'));
    assert(viaMcp.ok && (viaMcp.data as { notice?: string }).notice?.includes('element links'));
    ipc.choose(join(folder, 'koppelingen.ifc'));
    reasons.length = 0;
    await app.store.getState().saveFileAs();
    assert.deepEqual(reasons, ['ifcxModelSaveAsIfc']);
    assert.equal(app.store.getState().ifcxReferences, null);
    const plainIfcx = join(folder, 'eigen.ifcx');
    writeFileSync(plainIfcx, own);
    for (const [source, copyName] of [[plainIfcx, 'gewoon-ifcx.ifc'], [join(folder, 'planning-IFC4.ifc'), 'gewoon-ifc.ifc']]) {
      reasons.length = 0;
      const plain = await openAt(source);
      const copy = join(folder, copyName);
      ipc.choose(copy);
      await plain.getState().saveFileAs();
      assert.deepEqual(errors(plain), []);
      assert(isStep(bytesAt(copy)));
      assert.deepEqual(reasons, []);
    }
  } finally { resetPlanOnlyAsker(); ipc.dispose(); }

  const { resolveObjectURL } = await import('node:buffer');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const downloads: { name: string; bytes: Promise<ArrayBuffer> }[] = [];
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: {},
    createElement: () => ({ href: '', download: '', click() {
      downloads.push({ name: this.download, bytes: resolveObjectURL(this.href)!.arrayBuffer() });
    } }),
  } });
  try {
    const { store } = await newApp();
    await store.getState().openOpenedFile({ name: 'planning-met-model.ifcx', content: '', bytes: withModel, ref: null });
    await settledAfterOpen(store);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), []);
    assert.deepEqual(downloads.map(d => d.name), ['planning-met-model.ifcx']);
    const saved = readIfcx(new Uint8Array(await downloads[0].bytes));
    const original = readIfcx(withModel);
    assert.deepEqual(saved.modelSource, original.modelSource);
    assert.deepEqual(linkedElements(saved), original.elementLinks);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

await check(`openen legt formaat en versie vast; Ctrl+S schrijft IFCX in de worker, met de bekende versie en zonder classificatie`, async () => {
  const ipc = desktop();
  try {
    const path = join(dir, `ctrl-s.ifcx`); writeFileSync(path, own);
    const store = await openAt(path);
    const sw = workerOf.get(store)!;
    assert.equal(store.getState().filePath, path);
    assert.equal(store.getState().fileFormat, 'ifcx');
    assert.deepEqual(store.getState().knownTargetFingerprint, { sha256: hash(own), byteLength: own.byteLength, origin: 'opened' },
      'de lezer legt de versie vast');
    const id = shiftFirstTask(store);
    const duration = store.getState().tasks.find(t => t.id === id)!.time.scheduleDuration;
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    const written = bytesAt(path);
    assert(isIfcxText(written), 'het bestand is IFCX');
    assert.equal(readIfcx(written).tasks.find(t => t.id === id)!.time.scheduleDuration, duration);
    assert.equal(store.getState().isDirty, false);
    assert.deepEqual(store.getState().knownTargetFingerprint, { sha256: hash(written), byteLength: written.byteLength, origin: 'written' });
    assert.deepEqual(store.getState().ui.notifications.filter(n => n.messageKey.startsWith('notifications.foreignChanges')), [],
      'geen telling van vreemde gegevens (#1199): een IFCX-document heeft geen vreemd deel');
    assert.deepEqual(sw.jobs().map(j => j.kind === 'writer' && j.format), ['ifcx'], 'de worker rekende IFCX');
    assert.equal(sw.classified(), 0, 'het eigen doel met een bekende versie gaat niet door de classificatie');
    const tabs = store.getState().getOpenDocumentPayloads().length;
    await openInto(store, path);
    assert.equal(store.getState().getOpenDocumentPayloads().length, tabs, 'opnieuw openen geeft geen tweede tabblad');
    const from = ipc.calls.length;
    const reopened = await openAt(path);
    assert.equal(reopened.getState().ifcxReferences, null);
    assert(!reopened.getState().ui.notifications.some(n => n.messageKey.startsWith('ifcx.model.')));
    assert(!ipc.calls.slice(from).some(c => c.command === 'plugin:fs|read_file' && c.path?.startsWith(dir) && c.path !== path));
    assert.equal(shown(reopened.getState().tasks), shown(store.getState().tasks), 'heropend: dezelfde datums');
    assert.deepEqual([...(readIfcx(written).ifcLiteralCalendarIds ?? [])].sort(),
      [...(store.getState().ifcLiteralCalendarIds ?? [])].sort(), 'de letterlijke kalenders van het bestand zijn vastgelegd');
  } finally { ipc.dispose(); }
});

const NOT_IN_KERN_TASK_FIELDS = [
  'customTaskTypeId', 'levelingDelay', 'levelingDelayMinutes', 'levelingDelayElapsed', 'splitGaps', 'timephasedFinishFloor',
  'timephasedStartAnchor', 'timephasedDurationWalks', 'timephasedContours', 'mspTaskType', 'effortDriven', 'workRule',
  'p6DurationType', 'p6ActivityType', 'p6ProjectId', 'p6TaskId', 'p6ExplicitTargetWindow', 'p6CompletePctType',
  'p6ExpectedFinish', 'p6SuspendResume', 'color', 'activityCodes', 'customFields', 'constraint', 'constraint2', 'isHammock',
  'externalLinks', 'deadline', 'notes',
];
const NOT_IN_KERN_PROJECT_FIELDS = [
  'progressMode', 'schedulingOptions', 'schedulingProfile', 'defaultWorkRule', 'companyId', 'companyName', 'p6ProjectCode',
  'dependentProjectsFolder', 'anchorsFromOpenDocuments', 'showContractWeeks', 'contractStartDate',
];
const without = <T extends object>(object: T, keys: readonly string[]): T => {
  const copy = { ...object } as Record<string, unknown>;
  for (const key of keys) delete copy[key];
  return copy as T;
};
const kernPlanning = (full: ImportResult): ImportResult => ({
  ...full, resources: [], assignments: [], baselines: [], activeBaselineId: null, comparedBaselineIds: [null, null],
  activityCodeTypes: [], customFieldDefs: [], customTaskTypes: [], libraryPool: undefined,
  project: without(full.project, NOT_IN_KERN_PROJECT_FIELDS),
  tasks: full.tasks.map(task => ({ ...without(task, NOT_IN_KERN_TASK_FIELDS), resourceIds: [], time: without(task.time, ['calculatedFromStart', 'progressBeforeRecalculation']) })),
  sequences: full.sequences.map(sequence => without(sequence, ['p6StartAtPredecessorFinishBoundary'])),
});
const planningOf = (input: object) => {
  const { project, ...rest } = JSON.parse(JSON.stringify(input));
  return { ...rest, project: { ...project, modifiedAt: undefined } };
};
const sameFields = (a: Record<string, unknown>, b: Record<string, unknown>, label: string) => {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) assert.deepEqual(a[key], b[key], `${label}: het veld ${key}`);
};

for (const example of ['showcase-verbouwing-eengezinswoning.ifc', '03-kantoorgebouw-zuidas.ifc']) {
  await check(`IFCX en STEP uit dezelfde planning (${example}): dezelfde planning vlak vóór de activering en na doorrekenen; de laadgrens verandert niets aan readIfcx`, async () => {
    const kern = kernPlanning(readIFC(readFileSync(join(root, 'public/examples', example), 'utf8')));
    const stepText = writeIFC(kern);
    const options = DOCUMENT_READ_OPTIONS;
    const fromStep = await parseOpenedFile({ name: 'plan.ifc', text: stepText }, undefined, options);
    assert(!isMultiDocumentImport(fromStep));
    const opened = buildWriteIFCInput(payloadFromImport(structuredClone(fromStep), null), 'planOnly');
    const ifcxBytes = new TextEncoder().encode(writeIfcx(opened, new Date('2026-11-24T08:00:00.000Z')));
    const fromIfcx = await parseOpenedFile({ name: 'plan.ifcx', bytes: ifcxBytes }, undefined, options);
    assert(!isMultiDocumentImport(fromIfcx));
    sameFields(planningOf(buildWriteIFCInput(payloadFromImport(fromIfcx, null), 'planOnly')),
      planningOf(buildWriteIFCInput(payloadFromImport(fromStep, null), 'planOnly')), 'vlak vóór de activering');
    const read = readIfcx(ifcxBytes);
    const loaded = documentDataFromImport(structuredClone(read));
    assert.equal(loaded.minuteModelPending, false, 'geen omzetting naar het minutenmodel');
    for (const [key, value] of [['project', read.project], ['calendar', read.calendar], ['tasks', read.tasks], ['sequences', read.sequences],
      ['calendars', read.resourceCalendars ?? []], ['ifcGlobalIds', read.ifcGlobalIds ?? null], ['ifcLiteralCalendarIds', read.ifcLiteralCalendarIds ?? null]] as const) {
      assert.deepEqual(JSON.parse(JSON.stringify(loaded[key])), JSON.parse(JSON.stringify(value)), `de laadgrens laat ${key} zoals readIfcx het gaf`);
    }
    const asIfcx = join(dir, `uit-planning-${example}.ifcx`), asStep = join(dir, `uit-planning-${example}`);
    writeFileSync(asIfcx, ifcxBytes); writeFileSync(asStep, stepText);
    const a = await openAt(asIfcx), b = await openAt(asStep);
    assert.deepEqual(errors(a), []); assert.deepEqual(errors(b), []);
    sameFields(planningOf(buildWriteIFCInput(a.getState(), 'planOnly')), planningOf(buildWriteIFCInput(b.getState(), 'planOnly')), 'na doorrekenen');
    assert.equal(shown(a.getState().tasks), shown(b.getState().tasks), 'de getoonde datums');
    assert.deepEqual(a.getState().cpmResult?.criticalPath, b.getState().cpmResult?.criticalPath, 'het kritieke pad');
  });
}

await check('Opslaan als (desktop): voorgestelde naam op .ifcx, het IFCX-filter voorop, uitvoer IFCX', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, `bron-als.ifcx`); writeFileSync(path, own);
    const store = await openAt(path);
    shiftFirstTask(store);
    const target = join(dir, `nieuw.ifcx`); ipc.choose(target);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), []);
    assert.equal(ipc.dialogs.length, 1);
    assert(ipc.dialogs[0].defaultPath?.endsWith('.ifcx'), `voorgestelde naam ${ipc.dialogs[0].defaultPath}`);
    assert.deepEqual(ipc.dialogs[0].filters, [IFCX_FILTER, IFC_FILTER], 'het type van het document voorop, daarna IFC');
    const written = bytesAt(target);
    assert(isIfcxText(written));
    assert.equal(store.getState().filePath, target);
    assert.equal(store.getState().fileFormat, 'ifcx');
    assert.deepEqual(store.getState().knownTargetFingerprint, { sha256: hash(written), byteLength: written.byteLength, origin: 'written' });
    assert.equal(hash(bytesAt(path)), hash(own), 'het oude bestand bleef staan');
  } finally { ipc.dispose(); }
});

type Timeline = string[];
async function tracedApp(ipc: ReturnType<typeof desktop>) {
  const timeline: Timeline = [];
  const app = await newApp(saveWorker(), compute => (job, stop) => {
    timeline.push(`${job.kind === 'merge' ? 'merge' : job.format ?? 'ifc'}@${ipc.dialogs.length}`);
    return compute(job, stop);
  });
  return { store: app.store, timeline };
}
async function withPlanOnlyAnswers<T>(answers: Partial<Record<PlanOnlyReason, boolean>>, action: (asked: PlanOnlyReason[]) => Promise<T>): Promise<T> {
  const asked: PlanOnlyReason[] = [];
  setPlanOnlyAsker(async reason => { asked.push(reason); return answers[reason] ?? false; });
  try { return await action(asked); } finally { resetPlanOnlyAsker(); }
}
const headerSchema = (data: Uint8Array) => /FILE_SCHEMA\(\('([A-Z0-9_]+)'\)\)/.exec(text(data))?.[1];

const examplePath = join(root, 'public/examples/03-kantoorgebouw-zuidas.ifc');
const maximalPath = join(dir, 'maximale-fixture.ifc');
writeFileSync(maximalPath, writeIFC(maximalFixture));

for (const [name, sourcePath] of [['voorbeeld', examplePath], ['maximale fixture', maximalPath]] as const) {
  await check(`omzetten (${name}): IFC → IFCX en IFCX → IFC met Opslaan als, telkens heropenen en Ctrl+S; de uitvoer van het gekozen type pas na het venster`, async () => {
    const ipc = desktop();
    try {
      const slug = name.replace(/ /g, '-');
      const start = join(dir, `${slug}.ifc`); writeFileSync(start, readFileSync(sourcePath));
      const original = bytesAt(start);
      const { store, timeline } = await tracedApp(ipc);
      await openInto(store, start);
      assert.deepEqual(errors(store), []);
      assert.equal(store.getState().fileFormat, 'ifc');
      shiftFirstTask(store);
      const asIfcx = join(dir, `${slug}-om.ifcx`); ipc.choose(asIfcx);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), []);
      assert.deepEqual(ipc.dialogs[0].filters, [IFC_FILTER, IFCX_FILTER], 'IFC voorop bij een IFC-document');
      assert(ipc.dialogs[0].defaultPath?.endsWith('.ifc'), 'de voorgestelde naam houdt het type van het document');
      assert.deepEqual(timeline, ['ifc@0', 'ifcx@1'], 'eerst de uitvoer van het document, na het venster IFCX');
      const written = bytesAt(asIfcx);
      assert(isIfcxText(written), 'het nieuwe bestand is IFCX');
      assert.equal(store.getState().filePath, asIfcx);
      assert.equal(store.getState().fileFormat, 'ifcx');
      assert.equal(store.getState().isDirty, false);
      assert.deepEqual(store.getState().knownTargetFingerprint, { sha256: hash(written), byteLength: written.byteLength, origin: 'written' });
      assert.equal(hash(bytesAt(start)), hash(original), 'het IFC-bestand bleef staan');
      const reopenedIfcx = await openAt(asIfcx);
      assert.deepEqual(errors(reopenedIfcx), []);
      assert.equal(shown(reopenedIfcx.getState().tasks), shown(store.getState().tasks), 'heropend als IFCX: dezelfde datums');
      shiftFirstTask(store);
      assert.equal(await save(store), true, 'Ctrl+S na het omzetten');
      assert.deepEqual(errors(store), []);
      const saved = bytesAt(asIfcx);
      assert(isIfcxText(saved) && hash(saved) !== hash(written), 'Ctrl+S schrijft IFCX naar het nieuwe bestand');
      assert.deepEqual(timeline.slice(2), ['ifcx@1']);

      const back = join(dir, `${slug}-terug.ifc`); ipc.choose(back);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), []);
      assert.deepEqual(ipc.dialogs[1].filters, [IFCX_FILTER, IFC_FILTER], 'IFCX voorop bij een IFCX-document');
      assert(ipc.dialogs[1].defaultPath?.endsWith('.ifcx'));
      assert.deepEqual(timeline.slice(3), ['ifcx@1', 'ifc@2']);
      const step = bytesAt(back);
      assert(isStep(step), 'terug als STEP');
      assert.equal(headerSchema(step), headerSchema(original), 'het schema uit Projectinstellingen, dat van het oorspronkelijke bestand');
      assert.equal(store.getState().filePath, back);
      assert.equal(store.getState().fileFormat, 'ifc');
      assert.equal(store.getState().isDirty, false);
      assert.equal(hash(bytesAt(asIfcx)), hash(saved), 'het IFCX-bestand bleef staan');
      const reopenedStep = await openAt(back);
      assert.deepEqual(errors(reopenedStep), []);
      assert.equal(shown(reopenedStep.getState().tasks), shown(store.getState().tasks), 'heropend als IFC: dezelfde datums');
      shiftFirstTask(store);
      assert.equal(await save(store), true);
      assert(isStep(bytesAt(back)) && hash(bytesAt(back)) !== hash(step), 'Ctrl+S schrijft daarna STEP');
    } finally { ipc.dispose(); }
  });
}

await check('IFCX → IFC schrijft het schema uit Projectinstellingen, zonder schemavraag', async () => {
  const asked: string[] = [];
  setIfcSchemaAsker(async question => { asked.push(question.fileSchema); return null; });
  const ipc = desktop();
  try {
    for (const schema of ['IFC4', 'IFC4X3'] as const) {
      const path = join(dir, `schema-${schema}.ifcx`); writeFileSync(path, own);
      const store = await openAt(path);
      store.getState().applyProjectInfo({ ifcSchema: schema }, undefined);
      assert.equal(store.getState().project.ifcSchema, schema);
      const target = join(dir, `schema-${schema}.ifc`); ipc.choose(target);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), []);
      assert.equal(headerSchema(bytesAt(target)), schema, `het schema ${schema} uit Projectinstellingen`);
      assert.equal(store.getState().fileFormat, 'ifc');
    }
    assert.deepEqual(asked, [], 'geen schemavraag');
  } finally { ipc.dispose(); resetIfcSchemaAsker(); }
});

for (const reopen of [false, true]) {
  const route = reopen ? 'na heropenen' : 'in hetzelfde tabblad';
  await check(`Bonsai van IFC4 naar IFCX: alleen de planning, daarna Ctrl+S en terug naar IFC4 zonder schemavraag (${route})`, async () => {
    const ipc = desktop();
    const schemas: string[] = [];
    setIfcSchemaAsker(async question => { schemas.push(question.fileSchema); return null; });
    try {
      const model = join(dir, `bonsai-${route}.ifc`);
      const target = join(dir, `bonsai-${route}.ifcx`);
      const original = Buffer.from(withBonsaiWorkWeek(readFileSync(join(root, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8')));
      writeFileSync(model, original);
      const { store, timeline } = await tracedApp(ipc);
      await openInto(store, model);
      assert.deepEqual(errors(store), []);
      assert(store.getState().ifcSource?.foreign);
      assert.equal(store.getState().project.ifcSchemaUnconfirmed, 'IFC4');
      const task = store.getState().tasks.find(t => !t.childIds.length)!;
      store.getState().updateTask(task.id, { name: 'Voor omzetting' });
      ipc.choose(target);
      await withPlanOnlyAnswers({ ifcxSaveAs: false }, async asked => {
        await store.getState().saveFileAs();
        assert.deepEqual(asked, ['ifcxSaveAs']);
      });
      assert.deepEqual(errors(store), [], 'annuleren meldt niets');
      assert.equal(existsSync(target), false, 'annuleren schrijft niets');
      assert.deepEqual(timeline, ['merge@0'], 'na annuleren geen tweede berekening');
      assert.equal(store.getState().project.ifcSchemaUnconfirmed, 'IFC4');

      const refused = join(dir, 'beschermd-doel.ifcx');
      writeFileSync(refused, 'onleesbaar doel');
      ipc.choose(refused);
      await withPlanOnlyAnswers({ ifcxSaveAs: true }, async () => { await store.getState().saveFileAs(); });
      assert.deepEqual(errors(store), ['notifications.ifcUnreadableTargetSave']);
      assert.equal(readFileSync(refused, 'utf8'), 'onleesbaar doel');
      assert.deepEqual(timeline.slice(1), ['merge@1', 'ifcx@2']);
      clearNotices(store);
      assert.equal(store.getState().fileFormat, 'ifc');
      assert.equal(store.getState().filePath, model);
      assert(store.getState().ifcSource?.foreign);
      assert.equal(store.getState().project.ifcSchemaUnconfirmed, 'IFC4', 'het IFC-document houdt zijn vraag');

      ipc.choose(target);
      await withPlanOnlyAnswers({ ifcxSaveAs: true }, async asked => {
        await store.getState().saveFileAs();
        assert.deepEqual(asked, ['ifcxSaveAs']);
      });
      assert.deepEqual(timeline.slice(-2), ['merge@2', 'ifcx@3']);
      assert.deepEqual(errors(store), []);
      assert.deepEqual(schemas, []);
      const written = bytesAt(target);
      assert(isIfcxText(written));
      assert.ok(!text(written).includes('"ifcSchemaUnconfirmed"'), 'ook de IFCX-velddefinitie is weg');
      const planning = readIfcx(written);
      assert.equal(planning.tasks.length, store.getState().tasks.length);
      const elementsOf = (read: ReturnType<typeof readIfcx>) => [...read.work!.values()].map(work => [work.name, work.elements]);
      const wallPaths = [...text(original).matchAll(/=IFCWALL\('([^']+)'/g)].map(match => pathOfGlobalId(match[1]));
      const walls = store.getState().tasks.filter(t => planning.workReferences!.has(t.id)).map((t, index) => [t.name, [wallPaths[index]]]);
      assert.equal(walls.length, 2);
      assert.deepEqual(elementsOf(planning), walls);
      assert.equal(planning.project.ifcSchemaUnconfirmed, undefined, 'het geschreven IFCX draagt geen schemavraag');
      assert.equal(store.getState().project.ifcSchemaUnconfirmed, undefined, 'de vraag is uit het tabblad');
      assert.equal(store.getState().filePath, target);
      assert.equal(store.getState().ifcSource, null);
      assert.equal(store.getState().foreignSourceMark?.sourceMissing, false);
      assert.equal(store.getState().isDirty, false);

      const current = reopen ? await openAt(target) : store;
      if (reopen) {
        assert.equal(shown(current.getState().tasks), shown(store.getState().tasks));
      } else {
        current.getState().undo();
        assert.equal(current.getState().tasks.find(t => t.id === task.id)?.name, task.name);
      }
      assert.equal(current.getState().fileFormat, 'ifcx');
      assert.equal(current.getState().project.ifcSchemaUnconfirmed, undefined);
      assert.equal(current.getState().project.ifcSchema, 'IFC4');
      shiftFirstTask(current);
      const saved = await save(current);
      assert.deepEqual(schemas, [], 'Ctrl+S zonder schemavraag');
      assert.equal(saved, true);
      assert.deepEqual(errors(current), []);
      const updated = bytesAt(target);
      assert(isIfcxText(updated) && hash(updated) !== hash(written));
      assert.equal(shown(readIfcx(updated).tasks), shown(current.getState().tasks));
      assert.deepEqual(elementsOf(readIfcx(updated)).map(([, elements]) => elements), walls.map(([, elements]) => elements));

      const back = join(dir, `bonsai-${route}-terug.ifc`);
      ipc.choose(back);
      await withPlanOnlyAnswers({ ifcxModelSaveAsIfc: true }, async () => { await current.getState().saveFileAs(); });
      assert.deepEqual(schemas, [], 'Opslaan als zonder schemavraag');
      assert.deepEqual(errors(current), []);
      assert.equal(current.getState().filePath, back);
      assert.equal(headerSchema(bytesAt(back)), 'IFC4');
      assert.equal(readIFC(text(bytesAt(back))).project.ifcSchemaUnconfirmed, undefined);
      assert.equal(hash(bytesAt(model)), hash(original), 'het bronmodel bleef byte-gelijk');
    } finally { ipc.dispose(); resetIfcSchemaAsker(); }
  });
}

await check('van IFC naar IFCX: verwijderde taken komen met hun bouwdelen terug en plakken tijdens opslaan houdt de opslag niet tegen', async () => {
  const ipc = desktop();
  try {
    const model = join(dir, 'verwijderd.ifc');
    const target = join(dir, 'verwijderd.ifcx');
    writeFileSync(model, withBonsaiWorkWeek(readFileSync(join(root, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8')));
    let whileSaving: (() => void) | undefined;
    const { store } = await newApp(saveWorker(), compute => (job, stop) => {
      whileSaving?.();
      whileSaving = undefined;
      return compute(job, stop);
    });
    await openInto(store, model);
    const linked = store.getState().tasks.filter(t => store.getState().ifcSource!.elementLinks.has(t.id)).map(t => t.id);
    assert.equal(linked.length, 2);
    store.getState().setUI({ foreignChangesQuestion: false });
    store.getState().deleteTasksBulk(linked);
    ipc.choose(target);
    await withPlanOnlyAnswers({ ifcxSaveAs: true }, async () => { await store.getState().saveFileAs(); });
    assert.deepEqual(errors(store), []);
    assert.equal(readIfcx(bytesAt(target)).workReferences, undefined);
    store.getState().undo();
    assert.equal(await save(store), true);
    assert.deepEqual([...readIfcx(bytesAt(target)).workReferences!.keys()].sort(), [...linked].sort());

    store.getState().copyTasks(linked);
    shiftFirstTask(store);
    whileSaving = () => { store.getState().pasteTasks(); };
    const older = bytesAt(target);
    await save(store);
    assert.deepEqual(errors(store), []);
    assert.notDeepEqual(bytesAt(target), older);
    assert.equal(readIfcx(bytesAt(target)).workReferences!.size, 2);
    assert.equal(store.getState().isDirty, true, 'de geplakte taken staan nog niet in het bestand');
    assert.equal(await save(store), true);
    assert.equal(readIfcx(bytesAt(target)).workReferences!.size, 4);
  } finally { ipc.dispose(); }
});

await check('een eerder geschreven IFCX met een open vraag kan rechtstreeks terug naar IFC', async () => {
  const ipc = desktop();
  const asked: string[] = [];
  setIfcSchemaAsker(async question => { asked.push(question.fileSchema); return null; });
  try {
    const path = join(dir, 'oude-schemavraag.ifcx');
    const legacy = olderIfcx(readIfcx(own), new Date()).replace('            "wbsAutoNumber": {', [
      '            "ifcSchemaUnconfirmed": {', '              "dataType": "String",', '              "optional": true',
      '            },', '            "wbsAutoNumber": {',
    ].join('\n'));
    assert.equal(classifyIfcx(new TextEncoder().encode(legacy)), 'own', 'oud schema zonder open vraag');
    const marked = legacy.replace('"ifcSchema":"IFC4X3_ADD2"', '"ifcSchema":"IFC4","ifcSchemaUnconfirmed":"IFC4"');
    writeFileSync(path, marked);
    const old = readIfcx(bytesAt(path));
    assert.equal(old.project.ifcSchema, 'IFC4');
    assert.equal(old.project.ifcSchemaUnconfirmed, undefined);
    const malformed = marked.replace('"ifcSchemaUnconfirmed":"IFC4"', '"ifcSchemaUnconfirmed":42');
    assert.equal(classifyIfcx(new TextEncoder().encode(malformed)), 'unreadable');
    assert.equal(classifyIfcx(new TextEncoder().encode(marked.trimEnd())), 'unreadable', 'ook het oude profiel toetst de bytes');
    const store = await openAt(path);
    const back = join(dir, 'oude-schemavraag-terug.ifc');
    ipc.choose(back);
    await store.getState().saveFileAs();
    assert.deepEqual(asked, [], 'geen schemavraag vóór de kiezer');
    assert.deepEqual(errors(store), []);
    assert.equal(headerSchema(bytesAt(back)), 'IFC4');
    assert.equal(readIFC(text(bytesAt(back))).project.ifcSchemaUnconfirmed, undefined);

    const canadaBase = readIfcx(own);
    const generated = materializeHolidays({ country: 'CA', region: 'QC', bouwvak: 'geen' }, 2029, 2029);
    const canadaInput = buildWriteIFCInput(documentDataFromImport({ ...canadaBase, calendar: { ...canadaBase.calendar, ...generated } }), 'merge');
    const canadaText = olderIfcx(canadaInput, new Date());
    const currentDocument = JSON.parse(writeIfcx(canadaInput, new Date()));
    const legacyCanada = canadaText.replace('            "wbsAutoNumber": {', [
      '            "ifcSchemaUnconfirmed": {', '              "dataType": "String",', '              "optional": true',
      '            },', '            "wbsAutoNumber": {',
    ].join('\n'));
    const canadaPath = join(dir, 'oud-documentschema-canada.ifcx');
    assert.ok(legacyCanada.includes('"ifcSchemaUnconfirmed"'), 'de oude velddefinitie staat in de invoer');
    writeFileSync(canadaPath, legacyCanada);
    assert.equal(classifyIfcx(bytesAt(canadaPath)), 'own', 'oud documentschema met Canadese kalender is een eigen bestand');
    const caStore = await openAt(canadaPath);
    assert.deepEqual(errors(caStore), [], 'oud documentschema met Canadese kalender opent zonder melding');
    const caCalendar = caStore.getState().calendar;
    assert.equal(caCalendar.generation?.ruleSetId, 'CA');
    assert.deepEqual(caCalendar.holidays, generated.holidays);
    const caTasks = shown(caStore.getState().tasks);
    assert.equal(await save(caStore), true, 'Ctrl+S op het oude documentschema met Canadese kalender');
    const savedCanada = bytesAt(canadaPath);
    assert(isIfcxText(savedCanada));
    assert.ok(!text(savedCanada).includes('"ifcSchemaUnconfirmed"'), 'na opslaan is de teruggezette definitie weg');
    const savedDocument = JSON.parse(text(savedCanada));
    assert.ok(currentDocument.schemas[ATTRIBUTE.oneFactDocument]);
    assert.deepEqual(savedDocument.schemas[ATTRIBUTE.oneFactDocument], currentDocument.schemas[ATTRIBUTE.oneFactDocument], 'na opslaan is het documentschema het huidige');
    const caReopened = await openAt(canadaPath);
    assert.deepEqual(errors(caReopened), []);
    assert.deepEqual(caReopened.getState().calendar, caCalendar, 'de Canadese kalender komt met dezelfde feestdagen terug');
    assert.equal(shown(caReopened.getState().tasks), caTasks, 'de taakdatums zijn gelijk na heropenen');
    assert.equal(await save(caReopened), true);
    assertSameBytes(bytesAt(canadaPath), savedCanada, 'een tweede opslag zonder wijziging is bytegelijk');
  } finally { ipc.dispose(); resetIfcSchemaAsker(); }
});

await check('een oude STEP-herstelsnapshot of IFC-bewerking in een IFCX-tabblad neemt de schemavraag niet over', async () => {
  const { store } = await newApp();
  const snapshot = readIFC(writeIFC(maximalFixture));
  assert.equal(snapshot.project.ifcSchemaUnconfirmed, 'IFC4');
  const recovered = { ...snapshot, id: 'herstel-ifcx', filePath: null, isDirty: true, datesAsRecorded: false, ifcx: { known: null } };
  assert.deepEqual(store.getState().restoreDocuments([recovered], recovered.id).skippedIds, []);
  assert.equal(store.getState().fileFormat, 'ifcx');
  assert.equal(store.getState().project.ifcSchema, 'IFC4');
  assert.equal(store.getState().project.ifcSchemaUnconfirmed, undefined);
  store.getState().applyProjectEdit(snapshot);
  assert.equal(store.getState().fileFormat, 'ifcx');
  assert.equal(store.getState().project.ifcSchemaUnconfirmed, undefined);
});

await check('een open schemavraag bij IFC naar IFC komt vóór de kiezer', async () => {
  const ipc = desktop();
  try {
    const { store, timeline } = await tracedApp(ipc);
    await openInto(store, maximalPath);
    const asked: string[] = [];
    setIfcSchemaAsker(async question => {
      asked.push(question.fileSchema);
      assert.deepEqual(timeline, []);
      assert.equal(ipc.dialogs.length, 0);
      return question.keep;
    });
    const target = join(dir, 'schema-behouden.ifc');
    ipc.choose(target);
    await store.getState().saveFileAs();
    assert.deepEqual(asked, ['IFC4']);
    assert.deepEqual(errors(store), []);
    const bytes = bytesAt(target);
    assert.equal(headerSchema(bytes), 'IFC4');
    assert.equal(readIFC(text(bytes)).project.ifcSchemaUnconfirmed, undefined);
  } finally { ipc.dispose(); resetIfcSchemaAsker(); }
});

await check('een planning uit een XER-import naar IFCX neemt het P6-bronbestand mee, zonder vraag, en houdt het bij heropenen en opnieuw opslaan', async () => {
  const ipc = desktop();
  try {
    const xerPath = join(dir, 'p6-import.xer');
    writeFileSync(xerPath, readFileSync(join(root, 'tests/browser/fixtures/xer/zonder-bijzonderheden.xer')));
    const { store, timeline } = await tracedApp(ipc);
    await store.getState().openOpenedFile({ name: 'p6-import.xer', content: '', bytes: bytesAt(xerPath), ref: { kind: 'path', path: xerPath } });
    await settledAfterOpen(store);
    assert.deepEqual(errors(store), []);
    const archive = store.getState().xerSourceArchive!;
    const project = store.getState().xerSourceProjectId;
    assert(archive && project, 'het document draagt het P6-bronbestand');
    const renamed = store.getState().tasks.find(t => t.childIds.length === 0)!.id;
    store.getState().updateTask(renamed, { name: 'Hernoemd vóór IFCX' });
    const target = join(dir, 'p6-import.ifcx'); ipc.choose(target);
    await withPlanOnlyAnswers({}, async asked => {
      await store.getState().saveFileAs();
      assert.deepEqual(asked, []);
    });
    assert.deepEqual(errors(store), []);
    assert.equal(timeline.at(-1)?.startsWith('ifcx@'), true);
    assert(isIfcxText(bytesAt(target)));
    assert.equal(store.getState().fileFormat, 'ifcx');
    assert.equal(store.getState().xerSourceArchive?.sha256, archive.sha256, 'het document houdt het P6-bronbestand');
    const reopened = await openAt(target);
    assert.deepEqual(errors(reopened), []);
    assert.equal(reopened.getState().xerSourceArchive?.sha256, archive.sha256, 'heropend draagt het P6-bronbestand');
    assert.equal(reopened.getState().xerSourceProjectId, project);
    assert.deepEqual(reopened.getState().xerImportMetadata, store.getState().xerImportMetadata);
    store.getState().updateTask(renamed, { name: 'Hernoemd na IFCX' });
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    const again = await openAt(target);
    assert.deepEqual(errors(again), []);
    assert.equal(again.getState().tasks.find(t => t.id === renamed)?.name, 'Hernoemd na IFCX');
    assert.equal(again.getState().xerSourceArchive?.sha256, archive.sha256);
    assert.equal(shown(again.getState().tasks), shown(store.getState().tasks));
  } finally { ipc.dispose(); }
});

await check('de extensie volgt het gekozen type', async () => {
  const ipc = desktop();
  try {
    const stepPath = join(dir, 'extensie.ifc'); writeFileSync(stepPath, ownStep);
    const ifcxPath = join(dir, 'extensie.ifcx'); writeFileSync(ifcxPath, own);
    const cases: [string, string, string, 'ifc' | 'ifcx'][] = [
      [stepPath, 'zonder-type', 'zonder-type.ifc', 'ifc'],
      [ifcxPath, 'zonder-type-x', 'zonder-type-x.ifcx', 'ifcx'],
      [stepPath, 'hoofdletters.IFCX', 'hoofdletters.IFCX', 'ifcx'],
      [ifcxPath, 'naar-ifc.ifc', 'naar-ifc.ifc', 'ifc'],
    ];
    for (const [source, chosen, expected, format] of cases) {
      const store = await openAt(source);
      ipc.choose(join(dir, chosen));
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), [], chosen);
      assert.equal(store.getState().filePath, join(dir, expected), chosen);
      assert.equal(store.getState().fileFormat, format, chosen);
      assert(format === 'ifcx' ? isIfcxText(bytesAt(join(dir, expected))) : isStep(bytesAt(join(dir, expected))), chosen);
    }
  } finally { ipc.dispose(); }
});

await check(`hetzelfde type: Opslaan als naar een nieuwe en een bestaande naam en Ctrl+S rekenen STEP vóór het venster en bieden beide typen`, async () => {
  const ipc = desktop();
  try {
    const source = join(dir, 'zelfde-bron.ifc'); writeFileSync(source, ownStep);
    const existing = join(dir, 'zelfde-bestaand.ifc'); writeFileSync(existing, ownStep);
    const { store, timeline } = await tracedApp(ipc);
    await openInto(store, source);
    for (const target of [join(dir, 'zelfde-nieuw.ifc'), existing]) {
      shiftFirstTask(store);
      ipc.choose(target);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), []);
      assert.equal(store.getState().filePath, target);
      assert(isStep(bytesAt(target)));
    }
    shiftFirstTask(store);
    assert.equal(await save(store), true);
    assert(isStep(bytesAt(existing)));
    assert.deepEqual(timeline, ['ifc@0', 'ifc@1', 'ifc@2'], 'dezelfde berekeningen, vóór het venster');
    assert.deepEqual(ipc.dialogs.map(d => d.filters), [[IFC_FILTER, IFCX_FILTER], [IFC_FILTER, IFCX_FILTER]], 'beide typen in het venster');
  } finally { ipc.dispose(); }
});

await check('hetzelfde type bij een IFCX-document: één berekening vóór het venster, geen vraag', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, `zelfde-type.ifcx`); writeFileSync(path, own);
    const { store, timeline } = await tracedApp(ipc);
    await openInto(store, path);
    shiftFirstTask(store);
    const before = ipc.dialogs.length;
    const target = join(dir, `zelfde-type-kopie.ifcx`); ipc.choose(target);
    await withPlanOnlyAnswers({}, async asked => {
      await store.getState().saveFileAs();
      assert.deepEqual(asked, []);
    });
    assert.deepEqual(errors(store), []);
    assert.deepEqual(timeline, [`ifcx@${before}`]);
    assert(isIfcxText(bytesAt(target)));
  } finally { ipc.dispose(); }
});

await check('Automatisch opslaan naar het bestand schrijft een IFCX-document als IFCX, in de worker', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'autosave.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const sw = workerOf.get(store)!;
    store.setState(s => { s.autoSaveToFile = true; });
    const id = shiftFirstTask(store), duration = store.getState().tasks.find(t => t.id === id)!.time.scheduleDuration;
    await autosaveOf(store).flush();
    assert.deepEqual(errors(store), []);
    const written = bytesAt(path);
    assert(isIfcxText(written));
    assert.equal(readIfcx(written).tasks.find(t => t.id === id)!.time.scheduleDuration, duration);
    assert.equal(store.getState().isDirty, false);
    assert.deepEqual(sw.jobs().map(j => j.kind === 'writer' && j.format), ['ifcx']);
    assert.equal(sw.classified(), 0);
    assert.deepEqual(store.getState().knownTargetFingerprint, { sha256: hash(written), byteLength: written.byteLength, origin: 'written' });
  } finally { ipc.dispose(); }
});

await check('geen stapeling: een tik tijdens een lopende IFCX-schrijfbeurt start geen tweede', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'stapeling.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    store.setState(s => { s.autoSaveToFile = true; });
    shiftFirstTask(store);
    let running = 0, most = 0, started = 0, release: () => void = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const compute: IfcOutputCompute = async (job) => {
      started++; running++; most = Math.max(most, running);
      if (started === 1) await held;
      try { return await computeIfcOutputHere(job); } finally { running--; }
    };
    const autosave = createFileAutoSaveController({ getState: store.getState, enabled: () => true, compute });
    const first = autosave.flush();
    for (let turn = 0; turn < 50 && started === 0; turn++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(started, 1, 'de eerste ronde rekent');
    shiftFirstTask(store);
    const second = autosave.flush(), third = autosave.flush();
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(started, 1, 'tijdens de lopende schrijfbeurt start geen tweede');
    release();
    await Promise.all([first, second, third]);
    assert.equal(most, 1, 'nooit twee schrijfbeurten tegelijk');
    assert.equal(started, 2, 'één vervolgronde voor de latere wijziging, na de eerste');
    assert(isIfcxText(bytesAt(path)));
    assert.equal(store.getState().isDirty, false);
  } finally { ipc.dispose(); }
});

await check('crash na een bewerking, herstel, Ctrl+S: IFCX, byte-gelijk aan een opslag zonder crash; formaat en versie gaan mee', async () => {
  const ipc = desktop(mkdtempSync(join(tmpdir(), 'ops-ifcx-herstel-')));
  try {
    const plain = join(dir, 'zonder-crash.ifcx'), crashed = join(dir, 'met-crash.ifcx');
    writeFileSync(plain, own); writeFileSync(crashed, own);
    const reference = await openAt(plain);
    shiftFirstTask(reference);
    assert.equal(await save(reference), true);
    const store = await openAt(crashed);
    shiftFirstTask(store);
    const restored = await recoverInto(store);
    assert.equal(restored.getState().filePath, crashed);
    assert.equal(restored.getState().fileFormat, 'ifcx', 'het formaat overleeft crashherstel');
    assert.deepEqual(restored.getState().knownTargetFingerprint, store.getState().knownTargetFingerprint, 'de versie ook');
    assert.equal(await save(restored), true);
    assert.deepEqual(errors(restored), []);
    const after = bytesAt(crashed);
    assert(isIfcxText(after));
    assert.equal(hash(after), hash(bytesAt(plain)), 'byte-gelijk aan de opslag zonder crash');
  } finally { ipc.dispose(); }
});

await check('na herstel: een andere versie op het pad vóór de eerste opslag weigert met de melding van #1174', async () => {
  const ipc = desktop(mkdtempSync(join(tmpdir(), 'ops-ifcx-herstel-ander-')));
  try {
    const path = join(dir, 'herstel-ander.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    shiftFirstTask(store);
    const restored = await recoverInto(store);
    writeFileSync(path, other);
    assert.equal(await save(restored), false);
    assert.deepEqual(errors(restored), ['notifications.ifcForeignTargetChanged']);
    assert.equal(hash(bytesAt(path)), hash(other), 'de andere versie bleef staan');
  } finally { ipc.dispose(); }
});

await check(`een tweede instantie zet een andere geldige IFCX op het pad vóór de eerste opslag: weigert, de andere versie blijft`, async () => {
  const ipc = desktop();
  try {
    const path = join(dir, `tweede-instantie.ifcx`); writeFileSync(path, own);
    const store = await openAt(path);
    shiftFirstTask(store);
    assert.equal(classifyIfcx(other), 'own', 'de andere versie is zelf een geldige eigen IFCX');
    writeFileSync(path, other);
    ipc.faults.writeErrorAfter = 3;
    assert.equal(await save(store), false);
    ipc.faults.writeErrorAfter = null;
    assert.deepEqual(errors(store), ['notifications.ifcForeignTargetChanged'], 'een andere versie wint van een schijf vol op het tijdelijke bestand');
    assert.equal(hash(bytesAt(path)), hash(other));
    clearNotices(store);
    assert.equal(await save(store), false);
    assert.deepEqual(errors(store), ['notifications.ifcForeignTargetChanged']);
    assert.equal(hash(bytesAt(path)), hash(other));
    store.setState(s => { s.autoSaveToFile = true; }); clearNotices(store);
    await autosaveOf(store).flush();
    assert.deepEqual(errors(store), ['notifications.ifcForeignAutoSaveTargetChanged']);
    assert.equal(hash(bytesAt(path)), hash(other));
    assert.equal(store.getState().isDirty, true);
    const tabs = store.getState().getOpenDocumentPayloads().length;
    await openInto(store, path);
    assert.equal(store.getState().getOpenDocumentPayloads().length, tabs, 'opnieuw openen wisselt naar het bestaande tabblad');
    assert.equal(changedOnDiskShown(store.getState()), true, 'en zegt dat het bestand veranderde');
  } finally { ipc.dispose(); }
});

type Attributes = Record<string, Record<string, unknown>>;
const activityOf = (data: readonly IfcxEntry[], taskId: string) => (data.find(entry =>
  (entry.attributes as Attributes)['openaec::ops::v2::task']?.id === taskId)!.attributes as Attributes)['openaec::planning::activity'];
const editedOnDisk = (path: string, edit: (data: IfcxEntry[]) => void) => {
  const document = JSON.parse(text(bytesAt(path)));
  edit(document.data);
  writeFileSync(path, JSON.stringify(document, null, 2));
};
const dataAt = (path: string): IfcxEntry[] => JSON.parse(text(bytesAt(path))).data;
const RENAMED = 'Hernoemd in een ander programma';
const renameAnother = (store: Store, path: string, shifted: string) => {
  const another = store.getState().tasks.find(t => t.id !== shifted && t.childIds.length === 0)!.id;
  editedOnDisk(path, data => { activityOf(data, another).name = RENAMED; });
  return another;
};
const durationOf = (store: Store, id: string) => store.getState().tasks.find(t => t.id === id)?.time.scheduleDuration;
async function assertBothIn(path: string, store: Store, shifted: string, renamed: string) {
  assert.equal(activityOf(dataAt(path), renamed).name, RENAMED, 'de naam van de ander blijft');
  const reopened = await openAt(path);
  assert.equal(durationOf(reopened, shifted), durationOf(store, shifted), 'de wijziging van OPS staat erin');
  assert.equal(reopened.getState().tasks.find(t => t.id === renamed)?.name, RENAMED, 'het bestand gaat open met de naam van de ander');
}

await check('Ctrl+S nadat een ander programma het bestand wijzigde: de wijziging van OPS komt erbij en die van de ander blijft, ook bij de volgende opslag', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'erbovenop.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const id = shiftFirstTask(store);
    const another = renameAnother(store, path, id);
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    await assertBothIn(path, store, id, another);
    shiftFirstTask(store);
    assert.equal(await save(store), true);
    await assertBothIn(path, store, id, another);
  } finally { ipc.dispose(); }
});

await check('Ctrl+S nadat een ander programma hetzelfde gegeven wijzigde: weigert, het bestand van de ander blijft byte-gelijk', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'botsing.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const id = shiftFirstTask(store);
    editedOnDisk(path, data => { activityOf(data, id).duration = 'P40D'; });
    const theirs = bytesAt(path);
    assert.equal(await save(store), false);
    assert.deepEqual(errors(store), ['notifications.ifcxSaveClash']);
    assertSameBytes(bytesAt(path), theirs);
    store.setState(s => { s.autoSaveToFile = true; }); clearNotices(store);
    await autosaveOf(store).flush();
    assert.deepEqual(errors(store), ['notifications.ifcForeignAutoSaveTargetChanged']);
    assertSameBytes(bytesAt(path), theirs);
    assert.equal(store.getState().isDirty, true);
  } finally { ipc.dispose(); }
});

await check('Automatisch opslaan nadat een ander programma het bestand wijzigde: de wijziging van de ander blijft', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'autosave-erbovenop.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const id = shiftFirstTask(store);
    const another = renameAnother(store, path, id);
    store.setState(s => { s.autoSaveToFile = true; });
    await autosaveOf(store).flush();
    assert.deepEqual(errors(store), []);
    assert.equal(store.getState().isDirty, false);
    await assertBothIn(path, store, id, another);
  } finally { ipc.dispose(); }
});

await check('een mislukte opslag telt niet als geschreven: na een wijziging door een ander komt de wijziging van OPS er alsnog in', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'mislukt.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const id = shiftFirstTask(store);
    ipc.faults.writeErrorAfter = 3;
    assert.equal(await save(store), false);
    ipc.faults.writeErrorAfter = null;
    assertSameBytes(bytesAt(path), own, 'niets geschreven');
    const another = renameAnother(store, path, id);
    clearNotices(store);
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    await assertBothIn(path, store, id, another);
  } finally { ipc.dispose(); }
});

const shared = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifcx/extern/shared.ifcx')));
const OTHER_NODE = '{"path": "check-tool-other-program", "attributes": {"example::other": {"text": "é €", "number": 1.10000000000000000001}}}';
const withANode = (data: Uint8Array) => {
  const content = text(data);
  const at = content.search(/"data"\s*:\s*\[/);
  const open = content.indexOf('[', at) + 1;
  return content.slice(0, open) + OTHER_NODE + ',' + content.slice(open);
};

const everything = new TextEncoder().encode(writeIfcx(buildWriteIFCInput(documentDataFromImport(readIFC(writeIFC(maximalFixture))), 'planOnly')));
async function savedByTheApp(bytes: Uint8Array, slug: string) {
  const path = join(dir, `${slug}-eerste.ifcx`); writeFileSync(path, bytes);
  assert.equal(await save(await openAt(path)), true);
  return bytesAt(path);
}
for (const [name, given] of [['shared.ifcx uit de Blueprint', shared], ['een eigen bestand met alles wat de app kan maken', everything]] as const) {
  await check(`${name}: openen en opslaan verliest niets, ook met een wijziging en als een ander tussendoor opsloeg`, async () => {
    const ipc = desktop();
    try {
      const slug = given === shared ? 'shared' : 'alles';
      const original = given === shared ? shared : await savedByTheApp(given, slug);
      const path = join(dir, `${slug}.ifcx`); writeFileSync(path, original);
      const store = await openAt(path);
      assert.deepEqual(errors(store), []);
      assert.equal(await save(store), true);
      assertSameBytes(bytesAt(path), original, 'opslaan zonder wijziging laat elke byte staan');
      const copying = await openAt(path);
      ipc.choose(join(dir, `${slug}-kopie.ifcx`));
      await copying.getState().saveFileAs();
      assert.deepEqual(errors(copying), []);
      assertKeepsTheirs(original, bytesAt(join(dir, `${slug}-kopie.ifcx`)));
      store.getState().addTask({ name: 'Wand plaatsen' });
      assert.equal(await save(store), true);
      if (original === shared) assertKeepsTheirs(shared, bytesAt(path));
      store.getState().addTask({ name: 'Wand afwerken' });
      writeFileSync(path, withANode(bytesAt(path)));
      assert.equal(await save(store), true);
      assert(text(bytesAt(path)).includes('1.10000000000000000001'), 'de node van de ander staat er met elk cijfer');
      assert((await openAt(path)).getState().tasks.some(task => task.name === 'Wand afwerken'), 'de wijziging staat erin');
    } finally { ipc.dispose(); }
  });
}

await check('een kapot IFCX-bestand opent niet als leeg document', async () => {
  for (const content of ['', '{', '[]', '{"header": {}}']) {
    const path = join(dir, 'kapot.ifcx'); writeFileSync(path, content);
    const store = await openAt(path);
    assert.equal(errors(store).length, 1, `${JSON.stringify(content)} wordt geweigerd`);
    assert.equal(store.getState().filePath, null, `${JSON.stringify(content)} opent geen document`);
  }
});

const foreignIfcx = (() => {
  const document = JSON.parse(text(own));
  document.header.id = 'urn:ifccad:model:hello-wall';
  return new TextEncoder().encode(JSON.stringify(document, null, 2));
})();
const unreadableIfcx = new TextEncoder().encode(text(own).replace('"ifcxVersion": "ifcx_alpha"', '"ifcxVersion": "ifcx_alpha", "extra": 1'));
const truncatedIfcx = own.slice(0, Math.floor(own.byteLength / 2));

await check('doelbescherming: een bestaand IFCX van een ander, onleesbaar of afgekapt blijft staan op Opslaan als, Ctrl+S en Automatisch opslaan', async () => {
  assert.equal(classifyIfcx(foreignIfcx), 'foreign');
  assert.notEqual(classifyIfcx(unreadableIfcx), 'own');
  assert.equal(classifyIfcx(truncatedIfcx), 'not-ifcx');
  for (const [kind, content] of [['vreemd', foreignIfcx], ['onleesbaar', unreadableIfcx], ['afgekapt', truncatedIfcx]] as const) {
    const notice = classifyIfcx(content) === 'foreign' ? 'notifications.ifcForeignTargetSave' : 'notifications.ifcUnreadableTargetSave';
    const ipc = desktop();
    try {
      const target = join(dir, `doel-${kind}.ifcx`); writeFileSync(target, content);
      const path = join(dir, `bron-voor-doel-${kind}.ifcx`); writeFileSync(path, own);
      const store = await openAt(path);
      const sw = workerOf.get(store)!;
      shiftFirstTask(store); clearNotices(store);
      ipc.choose(target);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), [notice], `Opslaan als weigert (${kind})`);
      assert.equal(hash(bytesAt(target)), hash(content), 'het doel bleef byte-gelijk');
      assert.equal(sw.classified(), 1, 'de opslagworker classificeerde het onbekende doel');
      writeFileSync(path, content); clearNotices(store);
      if (kind === 'onleesbaar') {
        assert.equal(await save(store), true, 'Ctrl+S zet de wijziging op het bestand met een onbekend veld in de kop');
        assert.equal(JSON.parse(text(bytesAt(path))).header.extra, 1, 'het onbekende veld blijft');
        assert.equal((await openAt(path)).getState().tasks.length, store.getState().tasks.length, 'en het bestand gaat open');
        continue;
      }
      assert.equal(await save(store), false);
      assert.deepEqual(errors(store), ['notifications.ifcForeignTargetChanged'], 'Ctrl+S weigert op de versie');
      assert.equal(hash(bytesAt(path)), hash(content));
      store.setState(s => { s.autoSaveToFile = true; }); clearNotices(store);
      await autosaveOf(store).flush();
      assert.deepEqual(errors(store), ['notifications.ifcForeignAutoSaveTargetChanged'], 'Automatisch opslaan weigert');
      assert.equal(hash(bytesAt(path)), hash(content));
      assert.equal(store.getState().isDirty, true);
    } finally { ipc.dispose(); }
  }
});

await check('Opslaan als over een leeg bestand of een andere eigen IFCX mag; een eigen IFCX gaat door de classificatie in de worker', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'bron-voor-eigen-doel.ifcx'); writeFileSync(path, own);
    for (const [kind, content, classified] of [['leeg', new Uint8Array(), 0], ['eigen', other, 2]] as const) {
      const store = await openAt(path);
      const sw = workerOf.get(store)!;
      shiftFirstTask(store);
      const target = join(dir, `doel-${kind}.ifcx`); writeFileSync(target, content); ipc.choose(target);
      await store.getState().saveFileAs();
      assert.deepEqual(errors(store), [], kind);
      assert(isIfcxText(bytesAt(target)), kind);
      assert.equal(sw.classified(), classified, kind);
    }
  } finally { ipc.dispose(); }
});

await check('de worker start niet: IFCX valt terug op de hoofdthread, net als STEP', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'zonder-worker.ifcx'); writeFileSync(path, own);
    const store = await openAt(path, saveWorker('none'));
    shiftFirstTask(store); clearNotices(store);
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    assert(isIfcxText(bytesAt(path)) && hash(bytesAt(path)) !== hash(own));
    const target = join(dir, 'zonder-worker-nieuw.ifcx'); ipc.choose(target);
    shiftFirstTask(store); clearNotices(store);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), []);
    assert(isIfcxText(bytesAt(target)));
    const unmarked = (await newApp(null)).store;
    await openInto(unmarked, path);
    shiftFirstTask(unmarked); clearNotices(unmarked);
    assert.equal(await save(unmarked), true, 'een context zonder worker schrijft IFCX zelf');
    assert.deepEqual(errors(unmarked), []);
    const stepPath = join(dir, 'zonder-worker.ifc'); writeFileSync(stepPath, ownStep);
    const step = await openAt(stepPath, saveWorker('none'));
    shiftFirstTask(step);
    assert.equal(await save(step), true);
    assert.deepEqual(errors(step), []);
    assert(isStep(bytesAt(stepPath)));
  } finally { ipc.dispose(); }
});

await check('zonder classificatie in de worker weigert een IFCX-document een onbekend bestaand doel', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'zonder-classificatie.ifcx'); writeFileSync(path, own);
    const sw = saveWorker();
    const { createAppStoreContext } = await loadStore();
    const { store } = createAppStoreContext({ ifcSaveCompute: sw.client.compute });
    await openInto(store, path);
    shiftFirstTask(store);
    const target = join(dir, 'zonder-classificatie-doel.ifcx'); writeFileSync(target, other); ipc.choose(target);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), ['notifications.ifcUnreadableTargetSave']);
    assert.equal(hash(bytesAt(target)), hash(other));
  } finally { ipc.dispose(); }
});

await check('een ander programma verschoof starts in het eigen bestand: met een voorganger wordt dat SNET, zonder voorganger schuift de taak; opslaan bewaart het', async () => {
  const ipc = desktop();
  try {
    const doc = JSON.parse(text(own)) as { data: { attributes: Record<string, { name?: string; start?: string }> }[] };
    const activity = (name: string) => doc.data.find(entry => entry.attributes[ATTRIBUTE.activity]?.name === name)!.attributes[ATTRIBUTE.activity];
    activity('Earthworks for extension').start = '2027-05-27';
    activity('Start of refurbishment').start = '2027-05-10';
    const path = join(dir, 'verschoven-starts.ifcx'); writeFileSync(path, JSON.stringify(doc));
    const store = await openAt(path);
    assert.equal(store.getState().scheduleStale, true, 'de overgenomen starts rekenen opnieuw, zoals na een eigen verschuiving');
    store.getState().runCPM();
    const task = (name: string) => store.getState().tasks.find(t => t.name === name)!;
    const shown = store.getState().ui.notifications.map(n => n.messageKey);
    assert(shown.includes('notifications.startsMovedByOthers') && shown.includes('notifications.startSnetCreated'), shown.join());
    assert.equal(task('Earthworks for extension').constraint?.type, 'SNET');
    assert.equal(shownStart(task('Earthworks for extension')).slice(0, 10), '2027-05-27');
    assert.equal(task('Start of refurbishment').constraint?.type ?? 'ASAP', 'ASAP');
    assert.equal(shownStart(task('Start of refurbishment')).slice(0, 10), '2027-05-10');
    assert.equal(store.getState().isDirty, true);
    assert.equal(await save(store), true);
    assert.deepEqual(errors(store), []);
    const reopened = await openAt(path);
    const again = (name: string) => reopened.getState().tasks.find(t => t.name === name)!;
    assert(!reopened.getState().ui.notifications.some(n => n.messageKey.startsWith('notifications.startsMovedBy') || n.messageKey === 'notifications.startMovedByOther'));
    assert.equal(again('Earthworks for extension').constraint?.type, 'SNET');
    assert.equal(shownStart(again('Earthworks for extension')).slice(0, 10), '2027-05-27');
    assert.equal(shownStart(again('Start of refurbishment')).slice(0, 10), '2027-05-10');
    assert.equal(reopened.getState().isDirty, false);
  } finally { ipc.dispose(); }
});

await check('een planning uit schemarelease 2026.52.0: de voorganger wordt een relatie, Ctrl+S laat het bestand staan en Opslaan als bewaart alles', async () => {
  const ipc = desktop();
  try {
    const first = '9fbf9795-f837-57b3-aa25-806146e7285a', second = '771a2752-df00-5687-95f5-44fd0fbdb607';
    const old = new TextEncoder().encode(JSON.stringify({
      header: { id: 'urn:ander:planning', ifcxVersion: 'ifcx_alpha', dataVersion: '0.1.0', author: 'Ander programma', timestamp: '2026-12-23T00:00:00Z' },
      imports: [{ uri: 'https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v2026.52.0/openaec.ifcx' }], schemas: {},
      data: [
        { path: first, attributes: { [ATTRIBUTE.activity]: { start: '2027-01-08', endExclusive: '2027-01-09', status: 'planned' } } },
        { path: second, attributes: { [ATTRIBUTE.activity]: { start: '2027-01-11', endExclusive: '2027-01-12', status: 'planned', predecessor: first } } },
      ],
    }));
    const path = join(dir, 'release-52-0.ifcx'); writeFileSync(path, old);
    const store = await openAt(path);
    assert.deepEqual(store.getState().sequences.map(s => [s.predecessorId, s.successorId, s.type, s.lagDays]), [[first, second, 'FINISH_START', 0]]);
    store.getState().addTask({ name: 'Nieuw' }); clearNotices(store);
    assert.equal(await save(store), false);
    assert.deepEqual(errors(store), ['ifcx.releaseUnfit']);
    assert.equal(store.getState().ui.notifications[0].params?.release, '2026.52.0');
    assertSameBytes(bytesAt(path), old);
    const copy = join(dir, 'release-52-0-kopie.ifcx'); ipc.choose(copy); clearNotices(store);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), []);
    const saved = (await openAt(copy)).getState();
    const written = JSON.parse(new TextDecoder().decode(bytesAt(copy))) as { header: Record<string, unknown>; imports: unknown };
    assert.equal(schemaVersionOf(written), OPENAEC_SCHEMA_VERSION);
    assert.deepEqual(ifcxSchemaProblems(written), []);
    assert.deepEqual(saved.sequences.map(s => [s.predecessorId, s.successorId]), [[first, second]]);
    assert(saved.tasks.some(task => task.name === 'Nieuw'));
    const withDrawing = JSON.parse(text(old)) as { data: unknown[] };
    withDrawing.data.push({ path: 'laag-0', attributes: { 'ifccad::layer': { name: '0' } } });
    const drawingPath = join(dir, 'release-52-0-tekening.ifcx'); writeFileSync(drawingPath, JSON.stringify(withDrawing));
    const drawing = await openAt(drawingPath);
    drawing.getState().addTask({ name: 'Nieuw' });
    const drawingCopy = join(dir, 'release-52-0-tekening-kopie.ifcx'); ipc.choose(drawingCopy); clearNotices(drawing);
    await drawing.getState().saveFileAs();
    assert.deepEqual(errors(drawing), ['ifcx.releaseNotConvertible']);
    assert.equal(drawing.getState().ui.notifications[0].detail, 'ifccad::layer');
    assert(!existsSync(drawingCopy));
  } finally { ipc.dispose(); }
});

await check('een P6-bronbestand zonder geldig project: de kern weigert het schrijven met één melding; Automatisch opslaan rekent dezelfde inhoud niet opnieuw', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'resource.ifcx'); writeFileSync(path, own);
    const store = await openAt(path);
    const sw = workerOf.get(store)!;
    const imported = readXER(new Uint8Array(readFileSync(join(root, 'tests/browser/fixtures/xer/zonder-bijzonderheden.xer'))));
    assert(!('kind' in imported) && imported.xerSourceArchive && imported.xer, 'het XER-bestand geeft één document met bronarchief');
    store.setState({
      xerSourceArchive: imported.xerSourceArchive, xerImportMetadata: null, xerSourceProjectId: 'geen-project-in-dit-bestand',
    });
    shiftFirstTask(store);
    clearNotices(store);
    assert.equal(await save(store), false);
    assert.deepEqual(errors(store), ['ifcx.writeRefused']);
    assert.equal(store.getState().ui.notifications[0].detail, 'xerSourceProjectId');
    assert.equal(hash(bytesAt(path)), hash(own));
    assert.equal(store.getState().isDirty, true);
    store.setState(s => { s.autoSaveToFile = true; }); clearNotices(store);
    const autosave = autosaveOf(store);
    const before = sw.jobs().length;
    await autosave.flush(); await autosave.flush(); await autosave.flush();
    assert.equal(sw.jobs().length, before + 1, 'één schrijfbeurt voor dezelfde geweigerde inhoud');
    assert.deepEqual(errors(store), ['ifcx.writeRefused']);
    shiftFirstTask(store);
    await autosave.flush();
    assert.equal(sw.jobs().length, before + 2, 'na een wijziging probeert hij het opnieuw');
    assert.equal(hash(bytesAt(path)), hash(own));
  } finally { ipc.dispose(); }
});

await check('browser: een IFCX-document kiest een nieuw doel met de kiezer zoals IFC; zonder kiezer wordt het een download op .ifcx', async () => {
  const win = window as unknown as Record<string, unknown>;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, downloads: { blob: Blob; name: string }[] = [];
  URL.createObjectURL = blob => { downloads.push({ blob: blob as Blob, name: '' }); return 'blob:ifcx'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => { const a = { href: '', download: '', click: () => { downloads.at(-1)!.name = a.download; } }; return a; },
    documentElement: {},
  } });
  let pickerCalls = 0, writes = 0;
  const picked: Blob[] = [];
  let pickedHandle = { kind: 'file', name: 'kopie.ifcx',
    getFile: async () => new File([], 'kopie.ifcx'),
    createWritable: async () => {
      writes++;
      const parts: BlobPart[] = [];
      return { write: async (data: BlobPart) => { parts.push(data); }, close: async () => { picked.push(new Blob(parts)); }, abort: async () => {} };
    },
    queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false };
  win.showOpenFilePicker = async () => [];
  win.showSaveFilePicker = async () => { pickerCalls++; return pickedHandle; };
  try {
    const viaPicker = (await newApp()).store;
    await viaPicker.getState().openOpenedFile({ name: 'download.ifcx', content: '', bytes: own, ref: null });
    await settledAfterOpen(viaPicker);
    shiftFirstTask(viaPicker);
    await viaPicker.getState().saveFile();
    assert.deepEqual(errors(viaPicker), []);
    assert.equal(pickerCalls, 1, 'Ctrl+S zonder eigen handle opent de kiezer, zoals bij IFC');
    assert.equal(downloads.length, 0);
    assert(isIfcxText(new Uint8Array(await picked[0].arrayBuffer())));
    assert.equal(viaPicker.getState().fileHandle, pickedHandle, 'het gekozen bestand is het nieuwe schrijfdoel');
    assert.equal(viaPicker.getState().isDirty, false);
    const fresh = (await newApp()).store;
    assert.equal(fresh.getState().fileFormat, 'ifcx', 'een nieuwe planning is IFCX');
    fresh.getState().addTask({ name: 'Nieuw' });
    await fresh.getState().saveFile();
    assert.deepEqual(errors(fresh), []);
    assert.equal(pickerCalls, 2);
    assert(isIfcxText(new Uint8Array(await picked[1].arrayBuffer())));
    delete win.showOpenFilePicker; delete win.showSaveFilePicker;
    const store = (await newApp()).store;
    await store.getState().openOpenedFile({ name: 'download.ifcx', content: '', bytes: own, ref: null });
    await settledAfterOpen(store);
    assert.equal(store.getState().filePath, 'download.ifcx');
    assert.equal(store.getState().fileFormat, 'ifcx');
    shiftFirstTask(store);
    await store.getState().saveFile();
    assert.deepEqual(errors(store), []);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].name, `${store.getState().project.name}.ifcx`, 'de naam van main, met de extensie van het formaat');
    assert(isIfcxText(new Uint8Array(await downloads[0].blob.arrayBuffer())));
    await store.getState().saveFileAs();
    assert.equal(downloads.length, 2);
    assert.equal(downloads[1].name, downloads[0].name, 'Opslaan als stelt de naam van het document voor, op .ifcx');
    win.showOpenFilePicker = async () => [];
    win.showSaveFilePicker = async () => { pickerCalls++; return pickedHandle; };
    pickerCalls = 0; writes = 0;
    const step = (await newApp()).store;
    await step.getState().openOpenedFile({ name: 'stap.ifc', content: text(ownStep), ref: null });
    await settledAfterOpen(step);
    const stepTab = step.getState().activeDocumentId;
    assert.equal(step.getState().fileFormat, 'ifc');
    await step.getState().saveFileAs();
    assert.equal(pickerCalls, 1, 'een IFC-document gebruikt de kiezer zoals main');
    assert.deepEqual(errors(step), [], 'de kiezer gaf kopie.ifcx terug en had het al leeggemaakt: geen weigering');
    assert.equal(writes, 1, 'de planning staat als IFC in het gekozen bestand');
    delete win.showOpenFilePicker; delete win.showSaveFilePicker;
    await step.getState().openOpenedFile({ name: 'gevel.ifcx', content: '', bytes: facade, ref: null });
    await settledAfterOpen(step);
    step.getState().addTask({ name: 'Begane grond' });
    const beforeModel = downloads.length;
    assert.equal(await save(step), true);
    assert.equal(downloads[beforeModel].name, 'gevel.ifcx');
    const downloaded = new Uint8Array(await downloads[beforeModel].blob.arrayBuffer());
    assertKeepsTheirs(facade, downloaded);
    assert.deepEqual(readOwnPartOfIfcx(text(downloaded)).planning.tasks.map(task => task.name), ['Begane grond']);
    step.getState().switchDocument(stepTab);
    assert.equal(step.getState().fileFormat, 'ifc');
    pickedHandle = { ...pickedHandle, name: 'kopie.ifc' };
    win.showOpenFilePicker = async () => [];
    win.showSaveFilePicker = async () => { pickerCalls++; return pickedHandle; };
    const beforePicker: number = pickerCalls;
    const beforeWrites: number = writes;
    clearNotices(step);
    await step.getState().saveFileAs();
    assert.deepEqual(errors(step), []);
    assert.equal(pickerCalls, beforePicker + 1, 'de gewone planning gebruikt de kiezer terwijl het model open is');
    assert.equal(writes, beforeWrites + 1);
    assert.equal(step.getState().fileHandle, pickedHandle, 'de gekozen kopie is het nieuwe schrijfdoel');
    assert.equal(downloads.length, beforeModel + 1);
    delete win.showOpenFilePicker; delete win.showSaveFilePicker;
    const imported = (await newApp()).store;
    const source = foreignFile('werkpakketten');
    await imported.getState().openOpenedFile({ name: basename(source.path), content: '', bytes: source.bytes, ref: null });
    await settledAfterOpen(imported);
    assert.equal(await save(imported), true);
    const copy = downloads.at(-1)!;
    assert.equal(copy.name, basename(source.path));
    const firstCopy = await copy.blob.text();
    assert.equal(await save(imported), true);
    assert.equal(await downloads.at(-1)!.blob.text(), firstCopy);
    const older = firstCopy.replace(JSON.parse(firstCopy).header.timestamp, '2026-01-01T12:00:00.000Z');
    const reopened = (await newApp()).store;
    await reopened.getState().openOpenedFile({ name: copy.name, content: '', bytes: new TextEncoder().encode(older), ref: null });
    await settledAfterOpen(reopened);
    assert.deepEqual(errors(reopened), []);
    assert.equal(await save(reopened), true);
    assert(Buffer.from(await downloads.at(-1)!.blob.arrayBuffer()).equals(Buffer.from(older)), 'de heropende download blijft bytegelijk');
  } finally {
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    delete win.showOpenFilePicker; delete win.showSaveFilePicker;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

await check('browser: de opslaankiezer heeft het gekozen bestand al leeggemaakt; de app weigert die handle niet om een naam op .ifcx of om het open IFCX-model, maar schrijft wat gevraagd is', async () => {
  const win = window as unknown as Record<string, unknown>;
  const written = new Map<FileSystemFileHandle, string>();
  const pickedFile = (name: string, entry: object = {}) => {
    const chunks: string[] = [];
    const handle = { kind: 'file', name, entry,
      getFile: async () => new File([written.get(handle as unknown as FileSystemFileHandle) ?? ''], name),
      createWritable: async () => ({
        write: async (data: string | Uint8Array) => { chunks.push(typeof data === 'string' ? data : text(data)); },
        close: async () => { written.set(handle as unknown as FileSystemFileHandle, chunks.join('')); },
        abort: async () => {},
      }),
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      isSameEntry: async (other: { entry?: object }) => other?.entry === entry,
    };
    return handle as unknown as FileSystemFileHandle;
  };
  let picked = pickedFile('gevel.ifcx');
  win.showOpenFilePicker = async () => [];
  win.showSaveFilePicker = async () => picked;
  try {
    const store = (await newApp()).store;
    await store.getState().openOpenedFile({ name: 'stap.ifc', content: text(ownStep), ref: null });
    await settledAfterOpen(store);
    const stepTab = store.getState().activeDocumentId;
    clearNotices(store);
    await store.getState().saveFileAs();
    assert.deepEqual(errors(store), [], 'geen weigering na de kiezer: het bestand was al leeg');
    assert(isStep(new TextEncoder().encode(written.get(picked) ?? '')), 'de planning staat als IFC in het gekozen bestand, niet 0 bytes');
    assert.equal(store.getState().fileHandle, picked);
    assert.equal(store.getState().fileFormat, 'ifc');
    const notice = store.getState().ui.notifications.find(n => n.messageKey === 'ifcx.nameMismatchWritten');
    assert.equal(notice?.severity, 'info');
    assert.deepEqual(notice?.params, { file: 'gevel.ifcx' });
    for (const format of ['csv', 'ifc', 'saveAs'] as const) {
      const modelEntry = {};
      const modelHandle = pickedFile('model.ifcx', modelEntry);
      await store.getState().openOpenedFile({ name: 'model.ifcx', content: '', bytes: facade, ref: { kind: 'handle', handle: modelHandle } });
      await settledAfterOpen(store);
      assert.equal(store.getState().fileHandle, modelHandle);
      store.getState().switchDocument(stepTab);
      store.setState(s => { s.recentFiles = [
        { id: 'model', ref: { kind: 'handle', handle: modelHandle }, name: 'model.ifcx', addedAt: 2 },
        { id: 'ander', ref: { kind: 'handle', handle: pickedFile('model.ifcx') }, name: 'model.ifcx', addedAt: 1 },
      ]; });
      picked = pickedFile('model.ifcx', modelEntry);
      clearNotices(store);
      if (format === 'saveAs') await store.getState().saveFileAs();
      else await store.getState().exportAs(format);
      assert.deepEqual(errors(store), [], `${format}: geen weigering na de kiezer`);
      const content = written.get(picked);
      assert(content && content.length > 0, `${format}: het gekozen model kreeg de export, niet 0 bytes`);
      assert.deepEqual(store.getState().recentFiles.map(f => f.id), ['ander']);
      if (format === 'saveAs') {
        store.getState().updateTask(store.getState().tasks[0].id, { name: 'Afwerken gewijzigd' });
        assert.equal(await save(store), true);
        assert(written.get(picked)?.includes('Afwerken gewijzigd'));
      }
      if (format !== 'csv') {
        assert(isStep(new TextEncoder().encode(content)));
        const exported = store.getState().ui.notifications.find(n => n.messageKey === 'ifcx.nameMismatchWritten');
        assert.deepEqual(exported?.params, { file: 'model.ifcx' }, 'ifc: de export meldt dat de naam op .ifc moet');
      }
    }
  } finally {
    delete win.showOpenFilePicker; delete win.showSaveFilePicker;
  }
});

await check('browser: Openen, Recent en slepen met een andere handle voor hetzelfde IFCX-bestand maken het bestaande tabblad actief, met zijn wijziging', async () => {
  const { buildImportLabels } = await import('@/i18n/importLabels');
  const { openDroppedFiles } = await import('@/state/fileDrop');
  const labels = buildImportLabels((key) => key);
  const win = window as unknown as Record<string, unknown>;
  const handlesTo = (name: string, bytes: Uint8Array, canRead = () => true) => {
    const entry = {};
    return () => ({ kind: 'file', name, entry,
      getFile: async () => {
        if (!canRead()) throw new DOMException('Geen leesrecht', 'NotAllowedError');
        return new File([bytes.slice()], name);
      },
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      isSameEntry: async (other: { entry?: object }) => other?.entry === entry,
    }) as unknown as FileSystemFileHandle;
  };
  let picked: FileSystemFileHandle | null = null;
  win.showOpenFilePicker = async () => [picked];
  type Route = 'Openen' | 'Recent' | 'slepen';
  const openVia = async (store: Store, route: Route, handle: FileSystemFileHandle) => {
    if (route === 'Openen') { picked = handle; await store.getState().openFile(labels); return; }
    if (route === 'Recent') {
      store.setState(s => { s.recentFiles = [{ id: 'r', ref: { kind: 'handle', handle }, name: handle.name, addedAt: 1 }]; });
      await store.getState().openRecentFile('r', labels);
      await settledAfterOpen(store);
      return;
    }
    const readOptions = DOCUMENT_READ_OPTIONS;
    const data = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    await openDroppedFiles(store, [{ name: handle.name, read: async (beforeRead) => {
      const ref = { kind: 'handle', handle } as const;
      beforeRead?.(ref);
      return { name: handle.name, ...(readsAsBytes(handle.name, readOptions) ? { content: '', bytes: data } : { content: text(data) }), ref };
    } }], labels, () => false);
  };
  const opened = async (name: string, bytes: Uint8Array, route: Route) => {
    const handles = handlesTo(name, bytes);
    const store = (await newApp()).store;
    await openVia(store, 'Openen', handles());
    const first = store.getState().activeDocumentId;
    const taskId = shiftFirstTask(store);
    const edited = store.getState().tasks.find(t => t.id === taskId)!.time.scheduleDuration;
    store.getState().newDocument();
    await openVia(store, route, handles());
    return { store, first, taskId, edited };
  };
  const fileTabs = (store: Store) => store.getState().getOpenDocumentPayloads().filter(d => d.payload.fileHandle !== null).length;
  try {
    for (const route of ['Openen', 'Recent', 'slepen'] as const) {
      const model = (await newApp()).store;
      let firstReadable = true;
      await openVia(model, route, handlesTo('model.ifcx', facade, () => firstReadable)());
      assert.equal(model.getState().ifcxReferences?.modelSource, undefined);
      firstReadable = route !== 'Recent';
      await openVia(model, route, handlesTo('zonder-treffer.ifcx', withModel)());
      assert.equal(uncheckedModelLinks(model.getState()), true, `${route}: geen leesbaar model met de juiste hash`);
      assert.deepEqual(taskElementLinks(model.getState(), model.getState().tasks[0].id)?.map(link => link.found), [false, false]);
      const source = handlesTo('model.ifcx', linkedModel);
      await openVia(model, route, source());
      assert.deepEqual(errors(model), [], route);
      assert.notEqual(model.getState().fileHandle, null);
      model.getState().newDocument();
      await openVia(model, route, handlesTo('planning-met-model.ifcx', withModel)());
      assert.equal(uncheckedModelLinks(model.getState()), false, `${route}: het tweede gelijknamige model heeft de juiste hash`);
      assert.deepEqual(taskElementLinks(model.getState(), model.getState().tasks[0].id)?.map(link => link.found), [true, false]);
      const { store, first, taskId, edited } = await opened('plan.ifcx', own, route);
      assert.deepEqual(errors(store), [], route);
      assert.equal(fileTabs(store), 1, `${route}: geen tweede tabblad voor hetzelfde bestand`);
      assert.equal(store.getState().activeDocumentId, first, `${route}: het bestaande tabblad is actief`);
      assert.equal(store.getState().fileFormat, 'ifcx');
      assert.equal(store.getState().tasks.find(t => t.id === taskId)!.time.scheduleDuration, edited, `${route}: de wijziging blijft`);
      assert.equal(store.getState().isDirty, true, route);
      assert.equal(changedOnDiskShown(store.getState()), false, `${route}: het bestand op schijf is niet veranderd`);
    }
  } finally {
    delete win.showOpenFilePicker;
  }
});

await check('site: Ctrl+S schrijft IFCX naar het eigen bestand; Opslaan als normaliseert de naam op het formaat', async () => {
  const win = window as unknown as Record<string, unknown>;
  const requests: { id?: string; data: Blob; name?: string; baseVersion?: string }[] = [];
  win.openaecHost = { storage: {
    list: async () => [], versions: async () => [],
    open: async (id: string) => ({ data: new Blob([(id === 'gebouw' ? facade : own).slice().buffer]),
      file: { name: id === 'gebouw' ? 'gevel.ifcx' : 'site.ifcx', version: 'v1' } }),
    save: async (request: { id?: string; data: Blob; name?: string; baseVersion?: string }) => {
      requests.push(request);
      return { id: request.id ?? 'nieuw', name: request.name ?? 'site.ifcx', version: `v${requests.length + 1}` };
    },
  } };
  let asked = 'kopie';
  setSiteSaveAsker(async () => ({ kind: 'site', name: asked }));
  try {
    const store = (await newApp()).store;
    assert.equal(await store.getState().openFromSite('bron'), true,
      `site opent: ${JSON.stringify(store.getState().ui.notifications.map(n => [n.messageKey, n.detail]))}`);
    assert.equal(store.getState().siteFileId, 'bron');
    assert.equal(store.getState().fileFormat, 'ifcx');
    shiftFirstTask(store);
    assert.equal(await save(store), true, `site Ctrl+S: ${JSON.stringify(store.getState().ui.notifications.map(n => [n.messageKey, n.detail]))}`);
    assert.deepEqual(errors(store), []);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].id, 'bron');
    assert(isIfcxText(new Uint8Array(await requests[0].data.arrayBuffer())));
    await store.getState().saveFileAs();
    assert.equal(requests[1].name, 'kopie.ifcx', 'de naam krijgt de extensie van het formaat');
    asked = 'kopie.ifc';
    await store.getState().saveFileAs();
    assert.equal(requests[2].name, 'kopie.ifcx', 'een naam op .ifc wordt .ifcx');
    assert(isIfcxText(new Uint8Array(await requests[2].data.arrayBuffer())));
    assert.equal(await store.getState().openFromSite('gebouw'), true);
    assert.equal(store.getState().siteFileId, 'gebouw');
    store.getState().addTask({ name: 'Gevel plaatsen' });
    assert.equal(await save(store), true);
    const intoBuilding = requests.at(-1)!;
    assert.equal(intoBuilding.id, 'gebouw');
    const written = new Uint8Array(await intoBuilding.data.arrayBuffer());
    assertKeepsTheirs(facade, written);
    assert.deepEqual(readOwnPartOfIfcx(text(written)).planning.tasks.map(task => task.name), ['Gevel plaatsen']);
    store.getState().newDocument();
    assert.equal(await store.getState().foreignTargetCheck(null)({ kind: 'site', id: 'gebouw' }), true);
  } finally { delete win.openaecHost; resetSiteAskers(); }
});

await check('Exporteren → IFC van een IFCX-document blijft STEP; het eigen IFCX-bestand vervangt het nooit, ook niet via MCP met overwrite', async () => {
  const ipc = desktop();
  try {
    const path = join(dir, 'export-bron.ifcx'); writeFileSync(path, own);
    const app = await openApp(path);
    const store = app.store;
    const target = join(dir, 'export.ifc'); ipc.choose(target);
    await store.getState().exportAs('ifc');
    assert(isStep(bytesAt(target)));
    assert.equal(store.getState().filePath, path);
    clearNotices(store);
    ipc.choose(path);
    await store.getState().exportAs('ifc');
    assert.deepEqual(errors(store), []);
    assert(isStep(bytesAt(`${path}.ifc`)), 'kiest de planner het eigen bestand, dan volgt de naam het formaat: .ifcx.ifc');
    assert.equal(hash(bytesAt(path)), hash(own), 'het eigen IFCX-bestand bleef staan');
    const viaMcp = await exportViaMcp(app, path);
    assert.equal(viaMcp.ok, false, 'MCP met overwrite: true weigert');
    assert.equal(hash(bytesAt(path)), hash(own));
    const getFs = fileToolDeps.getFs;
    fileToolDeps.getFs = async () => ({ ...await realFs(), homeDir: async () => dir });
    try {
      const imported = await execute('file.open', { path }, mcpContext(app));
      assert(imported.ok, JSON.stringify(imported).slice(0, 300));
      assert.equal((imported.data as { format?: string }).format, 'IFCX', 'de MCP-import meldt het gelezen formaat');
    } finally { fileToolDeps.getFs = getFs; }
    const alias = join(dir, 'export-bron-alias.ifc');
    symlinkSync(path, alias);
    const viaAlias = await exportViaMcp(app, alias);
    assert.equal(viaAlias.ok, false, 'ook via een link met een andere naam');
    assert(JSON.stringify(viaAlias).includes('open document'), `de reden is het open IFCX-document: ${JSON.stringify(viaAlias).slice(0, 300)}`);
    assert.equal(hash(bytesAt(path)), hash(own));
  } finally { ipc.dispose(); }
});

await check('een STEP-bestand met de naam .ifcx opent niet als IFCX-document', async () => {
  const path = join(dir, 'step-met-ifcx-naam.ifcx'); writeFileSync(path, ownStep);
  const store = await openAt(path);
  assert.deepEqual(errors(store), ['ifcx.open.step']);
  assert.notEqual(store.getState().filePath, path);
  assert.equal(hash(bytesAt(path)), hash(ownStep));
});

type Route = 'Ctrl+S' | 'Automatisch opslaan' | 'na crashherstel' | 'na tabbladwissel' | 'na dupliceren' | 'MCP-export met overwrite';
const ROUTES: Route[] = ['Ctrl+S', 'Automatisch opslaan', 'na crashherstel', 'na tabbladwissel', 'na dupliceren', 'MCP-export met overwrite'];
const READS = ['ifc', 'ifcx'] as const;

await check('regel F: elke schrijfroute naar het eigen doel schrijft het gelezen formaat, of laat het doel byte-gelijk met een melding', async () => {
  let cases = 0;
  const outcomes: Record<string, number> = {};
  for (const read of READS) {
    for (const route of ROUTES) {
      const label = `${read}, ${route}`;
      const ipc = desktop();
      try {
        const path = join(dir, `regel-f-${cases}.${read}`);
        const start = read === 'ifcx' ? own : ownStep;
        writeFileSync(path, start);
        const app = await openApp(path);
        let store = app.store;
        assert.deepEqual(errors(store), [], `${label}: opent`);
        assert.equal(store.getState().fileFormat, read, `${label}: het gelezen formaat`);
        shiftFirstTask(store);
        clearNotices(store);
        let refusedByTool = false;
        if (route === 'Ctrl+S') await save(store);
        else if (route === 'Automatisch opslaan') {
          store.setState(s => { s.autoSaveToFile = true; });
          await autosaveOf(store).flush();
        } else if (route === 'na crashherstel') {
          store = await recoverInto(store);
          await save(store);
        } else if (route === 'na tabbladwissel') {
          const id = store.getState().activeDocumentId;
          store.getState().newDocument();
          store.getState().switchDocument(id);
          assert.equal(store.getState().fileFormat, read, `${label}: het formaat na de wissel`);
          await save(store);
        } else if (route === 'na dupliceren') {
          const id = store.getState().activeDocumentId;
          store.getState().duplicateDocument();
          assert.equal(store.getState().fileFormat, read, `${label}: de kopie houdt het formaat`);
          assert.equal(store.getState().filePath, null, `${label}: de kopie heeft geen doel`);
          store.getState().switchDocument(id);
          await save(store);
        } else {
          const result = await exportViaMcp(app, path);
          refusedByTool = !result.ok;
        }
        const after = bytesAt(path);
        const unchanged = hash(after) === hash(start);
        const wroteRead = !unchanged && (read === 'ifcx' ? isIfcxText(after) : isStep(after));
        const noticed = errors(store).length > 0 || refusedByTool;
        assert(wroteRead || (unchanged && noticed),
          `${label}: ${unchanged ? 'ongewijzigd zonder melding' : `het andere formaat geschreven (${text(after).slice(0, 20)})`}; ${JSON.stringify(errors(store))}`);
        const expectWrite = read === 'ifc' || route !== 'MCP-export met overwrite';
        assert.equal(wroteRead, expectWrite, `${label}: ${expectWrite ? 'schrijft' : 'weigert'}; ${JSON.stringify(errors(store))}`);
        const key = `${read}:${wroteRead ? 'geschreven' : 'geweigerd'}`;
        outcomes[key] = (outcomes[key] ?? 0) + 1;
        cases++;
      } finally { ipc.dispose(); }
    }
  }
  console.log(`  REGEL F: ${cases} gevallen ${JSON.stringify(outcomes)}`);
});

await check('twee planningen in één bestand: elk tabblad slaat alleen zijn eigen planning op en de relatie ertussen blijft', async () => {
  const ipc = desktop();
  try {
    const [a, b] = [own, other].map(bytes => JSON.parse(text(bytes)) as { data: IfcxEntry[]; schemas: Record<string, unknown> });
    const leaf = (data: IfcxEntry[]) => data.find(e => e.attributes[ATTRIBUTE.activity]
      && !data.some(o => o.attributes[ATTRIBUTE.activity]?.parent === e.path))!.path;
    const relation = { path: 'tussen', attributes: { [ATTRIBUTE.sequence]: { relatingProcess: leaf(a.data), relatedProcess: leaf(b.data), sequenceType: 'FINISH_START', timeLag: 'P2D' } } };
    const path = join(dir, 'twee-planningen.ifcx');
    writeFileSync(path, JSON.stringify({ ...a, schemas: { ...b.schemas, ...a.schemas }, data: [...a.data, ...b.data, relation] }, null, 2));
    const store = await openAt(path);
    const tabs = store.getState().getOpenDocumentPayloads().map(d => d.id);
    assert.equal(tabs.length, 2, JSON.stringify(store.getState().ui.notifications));
    for (const [index, id] of tabs.entries()) {
      store.getState().switchDocument(id);
      const task = store.getState().tasks.find(t => t.childIds.length === 0)!;
      store.getState().updateTask(task.id, { name: `Gewijzigd in tabblad ${index + 1}` });
      assert.equal(await save(store), true, JSON.stringify(store.getState().ui.notifications));
    }
    const saved: IfcxEntry[] = JSON.parse(text(bytesAt(path))).data;
    assert.deepEqual(saved.find(e => e.path === 'tussen')?.attributes, relation.attributes);
    const reopened = (await openAt(path)).getState().getOpenDocumentPayloads();
    assert.deepEqual(reopened.map(d => d.payload.tasks.filter(t => t.name.startsWith('Gewijzigd')).length), [1, 1]);
    assert.deepEqual(reopened.map(d => d.payload.tasks.flatMap(t => t.externalLinks ?? []).map(l => [l.direction, l.lagDays])), [[['successor', 2]], [['predecessor', 2]]]);
  } finally { ipc.dispose(); }
});

console.log(`\nIFCX in de app: ${passed} proeven geslaagd, ${failed} fouten`);
if (failed > 0) process.exit(1);
checkVoltooid();
