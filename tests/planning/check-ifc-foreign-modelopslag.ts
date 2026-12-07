import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkVoltooid } from './checkKit';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { mergeProblems } from './ifcMergeKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { followActivation } from './openingActivation';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { Classification } from '@/services/ifc/foreign/classify';
import type { IfcSaveWorkerRequest } from '@/services/ifc/saveWorker/ifcSaveProtocol';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignToOpen } = await import('@/services/ifc/foreign/foreignScan');
const { mergeIdPlan, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { taskSaveIntent, describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { verifyNormalizedOwnedProjection } = await import('@/services/ifc/foreign/mergeNativeRename');
const { writeVerifiedRelations } = await import('@/services/ifc/foreign/mergeRelationVerification');
const { renameIndex } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { placeVerifiedOwnedRows, projectOwnedInput } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { confirmRecordedPending, replaceWithRecoveryPending, serializeWithReplacementPlan } = await import('@/services/recovery/recoveryPendingSource');
const { runProjectFileWrite } = await import('@/services/fileAccess/writeCoordinator');
const { MINUTE_MODEL_TIME_MODEL } = await import('@/services/ifc/ifcConstants');
const { appendedStepIndex } = await import('@/services/ifc/foreign/mergeStepLayout');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { validateMergeOutput } = await import('@/services/ifc/foreign/mergeValidation');
const { carriesPlanningStamp } = await import('@/services/ifc/foreign/ownedPlanningStamp');
const { WORK_CONTROL_SLOT } = await import('@/services/ifc/ifcWorkControlSlots');

const fixture = new URL('../fixtures/ifc-foreign/model-ifc4.ifc', import.meta.url);
const model = readFileSync(fixture, 'utf8').replace(/\r?\n/g, '\r\n');
const modelProject = /^#(\d+)=IFCPROJECT\(/m.exec(model)![1];
const offset = Math.max(...[...model.matchAll(/^#(\d+)=/gm)].map(([, id]) => Number(id)));
const prefix = model.slice(0, model.lastIndexOf('ENDSEC;'));
const input = generateBenchmarkProject(100, { seed: 0x5eed });
input.project.ifcSchema = 'IFC4';
const solved = new CPMSolver(input.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(input.tasks, input.sequences).sequences, input.calendar, [input.calendar], solveOptionsFor(input.project)).solve();
applyCpmResult(input.tasks, solved, { projectCalendar: input.calendar, calendars: [input.calendar] });
const planning = writeIFCWithChoices(input, new Date('2026-01-05T00:00:01Z')).content;
const planningProject = Number(/^#(\d+)=IFCPROJECT\(/m.exec(planning)![1]);
const rows = planning.slice(planning.indexOf('DATA;\n') + 6, planning.lastIndexOf('ENDSEC;')).trimEnd().split('\n')
  .filter(row => !row.startsWith('#' + planningProject + '='))
  .map(row => replaceRefsOutsideText(row, id => '#' + (id === planningProject ? modelProject : offset + id)));
const bytes = new TextEncoder().encode(prefix + rows.join('\r\n') + '\r\n' + model.slice(model.lastIndexOf('ENDSEC;')));

{
  const rawModel = new TextEncoder().encode(model);
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'ongepland.ifc', content: '', bytes: rawModel, ref: null });
  const before = store.getState();
  assert.equal(before.tasks.length, 0);
  assert.ok(before.ifcSource?.buildingModel && !before.ifcSource.classes.includes(1));
  before.applyProjectEdit({
    ...input, project: { ...input.project, id: before.project.id, calendarId: before.calendar.id }, ifcGlobalIds: before.ifcGlobalIds ?? undefined,
    calendar: { ...input.calendar, id: before.calendar.id }, timeModel: MINUTE_MODEL_TIME_MODEL,
  });
  const state = store.getState();
  assert.equal(state.ifcSource, before.ifcSource);
  assert.equal(state.tasks.length, input.tasks.length);
  const plan = buildWriteIFCInput(state, 'merge');
  const { scan } = tellendeOpeningsscan(before.ifcSource);
  let retainedProjection = false;
  const result = await prepareIfcWrite(plan, before.ifcSource, undefined, undefined, { checkRename: true, sourceScan: scan,
    verifiedRename: (out, index, classification, projection) => {
      assert.ok(projection);
      const idPlan = () => mergeIdPlan(index, classification, out.source.stepIds, plan.calendar.id, out.bytes).plan;
      const reused = verifyNormalizedOwnedProjection(out.source, index, classification, idPlan, projection);
      const ordinary = verifyNormalizedOwnedProjection(out.source, index, classification, idPlan);
      assert.ok(reused?.taskStructure && ordinary?.taskStructure);
      assert.deepEqual(reused, ordinary, 'de eerste schrijversprojectie levert hetzelfde stempelbewijs');
      retainedProjection = reused.taskSpans === projection.written.taskSpans;
    },
  });
  assert.ok(retainedProjection, 'de gecontroleerde uitvoer hergebruikt de eerste schrijversprojectie');
  const full = await prepareIfcWrite(plan, before.ifcSource, async view => structuredClone(view), undefined, { checkRename: true });
  assert.deepEqual(result.bytes, full.bytes);
  assert.deepEqual(result.source.chunkStarts, full.source.chunkStarts);
  assert.deepEqual(result.source.chunkIds, full.source.chunkIds);
  assert.deepEqual(result.source.classes, full.source.classes);
  assert.deepEqual(result.source.elementLinks, full.source.elementLinks);
  assert.deepEqual(result.source.foreignReferences, full.source.foreignReferences);
  assert.deepEqual(result.source.sourceSlots, full.source.sourceSlots);
  assert.deepEqual(mergeProblems(rawModel, result.bytes, result.foreignChanges ?? []), []);

  const index = scanForeignStep(full.bytes);
  const owned = Array.from(full.source.chunkIds, (id, part) => ({ id, part }))
    .filter(({ part }) => full.source.classes[part] === 1);
  const placed = appendedStepIndex(result.bytes, scan.index, rawModel, owned);
  assert.ok(placed);
  for (let part = 0; part < placed.count; part++) {
    assert.equal(placed.id(part), index.id(part));
    assert.equal(placed.type(part), index.type(part));
    assert.equal(placed.start(part), index.start(part));
    assert.equal(placed.end(part), index.end(part));
    assert.deepEqual(placed.argTokens(part), index.argTokens(part));
    assert.equal(placed.outStart(part), index.outStart(part));
    assert.equal(placed.outEnd(part), index.outEnd(part));
    for (let ref = placed.outStart(part); ref < placed.outEnd(part); ref++) {
      assert.equal(placed.outArg(ref), index.outArg(ref));
      assert.equal(placed.outTarget(ref), index.outTarget(ref));
    }
    assert.equal(placed.inStart(part), index.inStart(part));
    assert.equal(placed.inEnd(part), index.inEnd(part));
    for (let ref = placed.inStart(part); ref < placed.inEnd(part); ref++) {
      assert.equal(placed.inArg(ref), index.inArg(ref));
      assert.equal(placed.inSource(ref), index.inSource(ref));
    }
  }
  const emitted = owned.find(({ part }) => index.type(part) === 'IFCRELDEFINESBYPROPERTIES'
    && index.type(index.refAt(part, 4)) === 'IFCPROJECT')!;
  const wall = Array.from(before.ifcSource.chunkIds).find(id => scan.index.type(scan.index.chunkOf(id)) === 'IFCWALL')!;
  const { part } = emitted;
  const text = new TextDecoder().decode(result.bytes);
  const row = new TextDecoder().decode(result.bytes.subarray(index.entityStart(part), index.end(part)));
  const projectReference = '#' + index.id(index.refAt(part, 4));
  const altered = (id: number) => new TextEncoder().encode(text.replace(row, row.replace(`(${projectReference})`, `(#${id})`)));
  const missing = altered(9999999);
  assert.equal(appendedStepIndex(missing, scan.index, rawModel, owned), undefined, 'een nieuwe loze verwijzing breekt de plaatsingscontrole');
  const other = altered(wall);
  const otherIndex = appendedStepIndex(other, scan.index, rawModel, owned);
  assert.ok(otherIndex);
  assert(validateMergeOutput(scan.index, scan.classification, rawModel, other, { placedIndex: otherIndex }).problems
    .some(problem => problem.includes('extra niet-P-stuk')), 'een verwijzing naar het verkeerde behouden object breekt de uitvoercontrole');

  const cleanResult = validateMergeOutput(scan.index, scan.classification, rawModel, result.bytes, { placedIndex: placed });
  assert.deepEqual(cleanResult.problems, []);
  assert.equal(cleanResult.appendedAt, scan.index.count - 1);
  const damagedPrefix = result.bytes.slice();
  damagedPrefix[Buffer.from(damagedPrefix).indexOf('Wand A')] = 66;
  const damagedIndex = appendedStepIndex(damagedPrefix, scan.index, rawModel, owned);
  assert.ok(damagedIndex);
  assert(validateMergeOutput(scan.index, scan.classification, rawModel, damagedPrefix, { placedIndex: damagedIndex }).problems
    .some(problem => problem.includes('niet-P-stuk')), 'veranderde behouden bytes breken het plaatsingsbewijs');
  const taskPart = owned.find(chunk => index.type(chunk.part) === 'IFCTASK')!.part;
  const taskGuid = index.globalId(taskPart);
  const wallGuid = scan.index.globalId(scan.index.chunkOf(wall));
  assert.equal(wallGuid.length, 22);
  const duplicate = new TextEncoder().encode(text.replace(`'${taskGuid}'`, `'${wallGuid}'`));
  const duplicateIndex = appendedStepIndex(duplicate, scan.index, rawModel, owned);
  assert.ok(duplicateIndex);
  assert(validateMergeOutput(scan.index, scan.classification, rawModel, duplicate, { placedIndex: duplicateIndex }).problems
    .some(problem => problem.includes('nieuwe dubbele GlobalId')), 'een nieuwe GlobalId kan niet met een behouden modelobject botsen');

  const differentCalendar = { ...plan, project: { ...plan.project, calendarId: input.calendar.id },
    calendar: { ...plan.calendar, id: input.calendar.id } };
  await assert.rejects(prepareIfcWrite(differentCalendar, before.ifcSource, undefined, undefined, { checkRename: true, sourceScan: scan }),
    (error: unknown) => !!error && typeof error === 'object' && 'cases' in error && Array.isArray(error.cases)
      && error.cases[0]?.kind === 'bronvorm-leest-anders');
}

function tellendeOpeningsscan(source: IfcSource) {
  const { bytes } = source;
  let scanned: { bytes: Uint8Array; index: StepIndex; classification: Classification } | undefined;
  let hits = 0;
  scanForeignToOpen(bytes, false, (index, classification) => {
    const application = index.application.bind(index);
    index.application = chunk => { hits++; return application(chunk); };
    scanned = { bytes, index, classification };
  });
  assert.ok(scanned);
  return { scan: scanned, hits: () => hits };
}

{
  const rawModel = new TextEncoder().encode(model);
  const port = new InProcessWorker();
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => port });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'ongepland-worker.ifc', content: '', bytes: rawModel, ref: null });
    const { activeDocumentId, ifcSource } = store.getState();
    assert.ok(ifcSource);
    assert.equal(await activation.proof(), false);
    const preparations = () => (port.requests as IfcSaveWorkerRequest[])
      .flatMap(request => 'bindOpening' in request ? [request.bindOpening] : []);
    assert.equal(preparations().length, 1, 'een ongepland model maakt geen bewaakte openingsplanning');
    const [opening] = preparations();
    assert.ok(opening.opening > 0 && !('bytes' in opening.source));
    const kept = port.mirrors.sourceScans.get(activeDocumentId);
    assert.ok(kept && kept.sha256 === ifcSource.sha256);
    assert.equal(port.mirrors.openings.size, 0);
    const state = store.getState();
    state.applyProjectEdit({
      ...input, project: { ...input.project, id: state.project.id, calendarId: state.calendar.id },
      ifcGlobalIds: state.ifcGlobalIds ?? undefined, calendar: { ...input.calendar, id: state.calendar.id },
      timeModel: MINUTE_MODEL_TIME_MODEL,
    });
    const { response } = await handleIfcSaveRequest({ id: 804, job: { kind: 'merge', document: activeDocumentId,
      source: ifcSource, input: buildWriteIFCInput(store.getState(), 'merge'), checkRename: true, keepRenameCandidate: true } }, port.mirrors);
    assert.ok('result' in response && response.result.kind === 'merge');
    const written = response.result.prepared.bytes;
    assert.ok(!port.terminated && port.mirrors.sourceScans.has(activeDocumentId));
    store.setState({ ifcSource: response.result.prepared.source });
    await port.mirror(port.mirrorRequests.at(-1)!);
    assert.equal(port.mirrors.sourceScans.has(activeDocumentId), false,
      'Een vervangen documentbron geeft de vastgehouden openingsscan in de worker vrij.');
    assert(carriesPlanningStamp(written), 'de eerste eigen planning bewaart de WBS-keuze en krijgt een stempel');
    await store.getState().openOpenedFile({ name: 'ongepland-heropend.ifc', content: '', bytes: written, ref: null });
    const reopened = store.getState();
    assert.equal(reopened.tasks.length, input.tasks.length);
    assert.ok(await activation.proof());
    assert.equal(preparations().length, 2);
    const task = reopened.tasks[0];
    reopened.updateTask(task.id, { name: 'Volgende bewerking' });
    const next = buildWriteIFCInput(store.getState(), 'merge');
    const source = reopened.ifcSource!;
    const output = await worker.compute({ kind: 'merge', checkRename: true, source, input: next }, undefined, reopened.activeDocumentId);
    assert.ok(output.prepared?.source.renameProof && output.prepared.source.renameProof.checked !== 'full',
      'de volgende bewerking verlaat de bewaakte writer');
  } finally {
    stopActivation();
    worker.dispose();
  }
}

const proofLine = /\/\*OPS-PLANNING-PROOF ([A-Za-z0-9._-]+) ([0-9a-f]{64})( [0-9a-f ]+)\*\/\r\n(?=END-ISO-10303-21;)/;
const changeProof = (file: Uint8Array, replace: (whole: string, version: string, digest: string, other: string) => string) => {
  const text = new TextDecoder().decode(file);
  assert.match(text, proofLine);
  return new TextEncoder().encode(text.replace(proofLine, replace));
};

async function checkOpeningProof(file: Uint8Array, viaStamp: boolean) {
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const port = new InProcessWorker();
    ports.push(port);
    return port;
  } });
  const commands = () => ports.flatMap(port => port.requests as IfcSaveWorkerRequest[]);
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'model-na-opslag.ifc', content: '', bytes: file, ref: null });
    const state = store.getState(), source = state.ifcSource!;
    const ready = await activation.proof();
    assert.equal(ready, viaStamp);
    if (!ready) return;
    const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
    state.updateTask(task.id, { name: task.name + ' aangepast' });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const result = await worker.compute({ kind: 'merge', input, source, checkRename: true, keepRenameCandidate: true },
      undefined, state.activeDocumentId);
    assert.equal(result.prepared?.source.renameProof?.checked, 'rename', 'De eerste bewerking na heropenen gebruikt het bronbewijs');
    const saved = result.prepared!.bytes;
    assert.equal(new TextDecoder().decode(saved.subarray(0, Buffer.byteLength(prefix))), prefix);
    assert.match(new TextDecoder().decode(saved), proofLine);
    const back = await readIfcBytes(saved);
    assert.equal(back.tasks.find(value => value.id === task.id)?.name, task.name + ' aangepast');

    const lastSource = result.prepared!.source;
    worker.compute.finishRename?.(state.activeDocumentId, lastSource);
    state.moveTask(task.id, task.parentId, 3);
    const moved = buildWriteIFCInput(store.getState(), 'merge');
    const subtle = globalThis.crypto.subtle;
    const digest = subtle.digest;
    const hashedLengths: number[] = [];
    subtle.digest = function (algorithm, bytes) {
      hashedLengths.push(bytes.byteLength);
      return digest.call(this, algorithm, bytes);
    };
    const next = await (async () => {
      try {
        return (await worker.compute({ kind: 'merge', input: moved, source: lastSource, checkRename: true, keepRenameCandidate: true },
          undefined, state.activeDocumentId)).prepared;
      } finally { subtle.digest = digest; }
    })();
    assert.ok(next && next.source.renameProof?.checked === 'task-structure');
    worker.compute.finishRename?.(state.activeDocumentId, next.source);
    assert.equal(hashedLengths.filter(length => length === next.bytes.length).length, 1, 'De uiteindelijke plaatsingsbytes worden één keer gehasht.');
    assert.ok(!hashedLengths.includes(Buffer.byteLength(prefix)), 'De bewezen modelprefix hoeft niet opnieuw te worden gehasht.');
    assert.equal(next.sha256, createHash('sha256').update(next.bytes).digest('hex'));
    const beforeStamp = proofLine.exec(new TextDecoder().decode(saved));
    const afterStamp = proofLine.exec(new TextDecoder().decode(next.bytes));
    assert.ok(beforeStamp && afterStamp);
    assert.notEqual(afterStamp[2], beforeStamp[2]);
    assert.equal(afterStamp[3], beforeStamp[3]);
    const { scan } = tellendeOpeningsscan(next.source);
    const start = scan.index.entityStart(scan.classification.classes.indexOf(1));
    const end = scan.index.end(scan.classification.classes.lastIndexOf(1));
    assert.equal(afterStamp[2], createHash('sha256').update(next.bytes.subarray(start, end)).digest('hex'));

    const requestCount = commands().length;
    state.updateTask(task.id, { name: 'Naam met projectwijziging' });
    state.setProject({ name: 'Gewijzigde projectnaam' });
    const combined = buildWriteIFCInput(store.getState(), 'merge');
    assert.equal(taskSaveIntent(next.source.opened!, combined), undefined);
    const afterCombined = (await worker.compute({ kind: 'merge', input: combined, source: next.source, checkRename: true, keepRenameCandidate: true },
      undefined, state.activeDocumentId)).prepared;
    assert.equal(afterCombined?.source.renameProof?.checked, 'planning');
    assert.ok(commands().slice(requestCount).some(request => 'planning' in request));
    assert.ok(commands().slice(requestCount).every(request => !('job' in request)));
    assert.equal(Buffer.compare(afterCombined!.bytes.subarray(0, Buffer.byteLength(prefix)), new TextEncoder().encode(prefix)), 0);
    const reopened = await readIfcBytes(afterCombined!.bytes);
    assert.equal(reopened.tasks.find(value => value.id === task.id)?.name, 'Naam met projectwijziging');
    assert.equal(reopened.project.name, 'Gewijzigde projectnaam');
    const { matchesPlacedPlanning } = await import('@/services/ifc/foreign/mergeWriter');
    const decode = new TextDecoder(), encode = new TextEncoder();
    const actualText = decode.decode(afterCombined!.bytes);
    const omittedText = actualText.replace(
      /^(#\d+=IFCTASK\([^\r\n]*?)'Naam met projectwijziging'/m, "$1'" + task.name + " aangepast'");
    assert.notEqual(omittedText, actualText);
    const omitted = encode.encode(omittedText);
    const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
    assert.equal(await matchesPlacedPlanning(scanForeignStep(afterCombined!.bytes), afterCombined!.bytes, next.source.opened!,
      combined, afterCombined!.literalCalendarIds, afterCombined!.source.stepIds), true);
    assert.equal(await matchesPlacedPlanning(scanForeignStep(omitted), omitted, next.source.opened!,
      combined, afterCombined!.literalCalendarIds, afterCombined!.source.stepIds), false, 'Een gewijzigde projectnaam bewijst de weggelaten taaknaam niet.');
    worker.compute.finishRename?.(state.activeDocumentId, afterCombined!.source);

    const { id: _calendarId, ...calendar } = state.calendar;
    const resource = state.resources[0];
    const libraryCalendar = state.addCalendar({ ...calendar, name: 'Nieuwe modelkalender' });
    state.updateResource(resource.id, { calendarId: libraryCalendar });
    state.ensureProjectTaskType({ id: 'model-type', name: 'Nieuw modeltaaktype' });
    state.updateTask(task.id, { taskType: 'USERDEFINED', customTaskTypeId: 'model-type' });
    const code = state.addActivityCodeType('Modelcode');
    state.setTaskActivityCode(task.id, code, state.addActivityCodeValue(code, { code: 'A' }));
    const catalog = buildWriteIFCInput(store.getState(), 'merge');
    const final = (await worker.compute({ kind: 'merge', input: catalog, source: afterCombined!.source, checkRename: true },
      undefined, state.activeDocumentId)).prepared;
    assert.equal(final?.source.renameProof?.checked, 'planning', 'Nieuwe kalender, taaktype en code krijgen bewezen STEP-records.');
    assert.equal(Buffer.compare(final!.bytes.subarray(0, Buffer.byteLength(prefix)), new TextEncoder().encode(prefix)), 0);
    const catalogBack = await readIfcBytes(final!.bytes);
    assert.ok(catalogBack.resourceCalendars?.some(value => value.name === 'Nieuwe modelkalender'
      && catalogBack.resources.some(item => item.name === resource.name && item.calendarId === value.id)));
    assert.equal(catalogBack.tasks.find(value => value.id === task.id)?.customTaskTypeId, 'model-type');
    assert.ok(catalogBack.activityCodeTypes?.some(value => value.name === 'Modelcode'));

    const retained = commands().reverse().find(request => 'planning' in request);
    assert.ok(retained && 'planning' in retained);
    const { source: base, index: layout } = retained.planning;
    const { scan: scanned } = tellendeOpeningsscan(base);
    const original = scanned.index;
    const writtenAt = new Date();
    const projected = projectOwnedInput(base, layout, layout.taskStructure!, original, catalog,
      { properties: new Map(), taskIds: new Set() }, writtenAt)!;
    const relation = projected.emitted.get('_rel_structmeta');
    const wall = Array.from({ length: original.count }, (_, part) => part).find(part => original.type(part) === 'IFCWALL');
    assert.ok(typeof relation === 'number' && wall !== undefined);
    const malicious = projected.rows.map(row => typeof row !== 'number' && row.id === relation ? { ...row,
      line: replaceRefsOutsideText(row.line, id => id === layout.recoveryPlan?.project ? '#' + original.id(wall) : undefined),
    } : row);
    assert.notDeepEqual(malicious, projected.rows);
    assert.equal(await placeVerifiedOwnedRows(base, layout, original, catalog,
      { ...projected, rows: malicious }, 'planning', false, writtenAt), undefined, 'Een structuurset mag niet naar een vreemd modelobject wijzen.');
  } finally { stopActivation(); worker.dispose(); }
}

let enteringFull!: () => void;
const askedForFull = new Promise<void>(resolve => { enteringFull = resolve; });
class WaitingForFullProof extends InProcessWorker {
  override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
    const request = message as IfcSaveWorkerRequest;
    if ('bindOpening' in request) { enteringFull(); return; }
    super.postMessage(message, options);
  }
}
const pendingPort = new WaitingForFullProof();
let initialPort = true;
let stopEarlyActivation = () => {};
const earlyWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
  if (!initialPort) return new InProcessWorker();
  initialPort = false;
  return pendingPort;
} });
try {
  const { store } = createAppStoreContext({ ifcSaveCompute: earlyWorker.compute, scanIfcForSave: earlyWorker.scanIfcForSave });
  const activation = await followActivation(store, earlyWorker);
  stopEarlyActivation = activation.stop;
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'model-zonder-stempel.ifc', content: '', bytes, ref: null });
  const state = store.getState(), source = state.ifcSource!;
  const ready = activation.proof();
  await askedForFull;
  const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
  state.updateTask(task.id, { name: task.name + ' vroeg' });
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const result = await earlyWorker.compute({ kind: 'merge', input, source, checkRename: true }, undefined, state.activeDocumentId);
  assert.ok(pendingPort.terminated, 'Opslag zonder beschikbaar bewijs wacht niet op de openingsbinding');
  assert.equal(await ready, false);
  assert.equal(result.prepared?.source.renameProof?.checked, 'full');
  assert.equal((await readIfcBytes(result.prepared!.bytes)).tasks.find(value => value.id === task.id)?.name, task.name + ' vroeg');
} finally { stopEarlyActivation(); earlyWorker.dispose(); }

async function placeFixturePlanning(file: Uint8Array): Promise<Uint8Array> {
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'model-voor-planningsopslag.ifc', content: '', bytes: file, ref: null });
  const state = store.getState(), source = state.ifcSource!;
  const task = state.tasks.find(value => !value.childIds.length)!;
  state.updateTask(task.id, { description: 'Geplaatste planning' });
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', document: state.activeDocumentId, source,
    input, checkRename: true, keepRenameCandidate: true } }, new WorkerMirrors());
  assert('result' in response && response.result.kind === 'merge');
  assert(carriesPlanningStamp(response.result.prepared.bytes));
  return response.result.prepared.bytes;
}

const stampedFixture = await placeFixturePlanning(bytes);
for (const action of ['duur en F5', 'verplaatsen', 'toevoegen', 'relatievertraging', 'hernoemen'] as const) {
  reseed(804);
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => new InProcessWorker() });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'gebouwmodel.ifc', content: '', bytes: stampedFixture, ref: null });
    const before = store.getState(), source = before.ifcSource!;
    assert.ok(source.buildingModel, 'Het gebouwmodel opent via de bytes-route');
    assert.ok(await activation.proof(), 'Gestempeld openingsbewijs voor het gebouwmodel');
    const task = before.tasks.find(value => value.id === 'bm-leaf-0')!;
    let expected = 'task-structure';
    if (action === 'duur en F5') {
      before.updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 2 } });
      store.getState().runCPM();
      expected = 'task-time';
    } else if (action === 'verplaatsen') before.moveTask(task.id, task.parentId, 3);
    else if (action === 'toevoegen') before.addTask({ name: 'Nieuwe modeltaak', parentId: task.parentId,
      position: { anchorId: task.id, where: 'below' } });
    else if (action === 'hernoemen') {
      expected = 'rename';
      before.updateTask(task.id, { name: 'Hernoemd met bewaarde modelkop' });
    } else {
      const { id, lagDays } = before.sequences[0];
      assert.ok(before.updateSequence(id, { lagDays: (lagDays ?? 0) + 2 }));
      expected = 'relations';
    }
    const edited = buildWriteIFCInput(store.getState(), 'merge');
    assert.equal(taskSaveIntent(source.opened!, edited)?.kind, expected, JSON.stringify(describeIfcEdits(source.opened!, edited).map(edit => edit.path).slice(0, 15)));
    const guarded = await prepareIfcWrite(edited, source);
    const fast = await worker.compute({ kind: 'merge', input: edited, source, checkRename: true }, undefined, before.activeDocumentId);
    assert.equal(fast.prepared?.source.renameProof?.checked, expected, action);
    const saved = fast.prepared!.bytes;
    assert.deepEqual(mergeProblems(changeProof(stampedFixture, () => ''), changeProof(saved, () => '')), [], action);
    assert.equal(new TextDecoder().decode(saved.subarray(0, Buffer.byteLength(prefix))), prefix, action);
    const reopened = await readIfcBytes(saved), oracle = await readIfcBytes(guarded.bytes);
    assert.deepEqual(reopened.tasks, oracle.tasks, action);
    assert.deepEqual(reopened.sequences, oracle.sequences, action);
    assert.equal(reopened.project.ifcSchema, 'IFC4', action);
    assert.deepEqual(fast.prepared?.source.chunkStarts, reopened.ifcSource?.chunkStarts, action);
    if (action === 'hernoemen') {
      assert.ok(carriesPlanningStamp(saved));
      const { scan } = tellendeOpeningsscan(fast.prepared!.source);
      const owner = scan.index.refAt(scan.classification.selection.liveSchedules[0], WORK_CONTROL_SLOT.ownerHistory);
      const ownerTime = new Date(Number(scan.index.argTokens(owner)?.[7]) * 1000).toISOString().slice(0, 19);
      const fileTime = /^FILE_NAME\('[^']*','([^']+)'/m.exec(prefix)?.[1];
      assert.ok(fileTime && ownerTime !== fileTime, 'De bewaarde modelkop houdt haar eigen klok.');
      const savedGeneration = worker.generation;
      await store.getState().openOpenedFile({ name: 'gebouwmodel-opnieuw.ifc', content: '', bytes: saved, ref: null });
      assert.ok(worker.generation > savedGeneration, 'De heropening krijgt een verse opslagworker.');
      assert.ok(await activation.proof(),
        'De productieworker bevestigt het stempelbewijs na heropenen met een andere FILE_NAME-klok.');
    }
    if (action === 'duur en F5' || action === 'toevoegen') {
      const state = store.getState(), document = state.activeDocumentId, candidate = fast.prepared!;
      assert.ok(candidate.recoveryPlan?.snapshot);
      let verified = false;
      let failed: unknown;
      const unregister = registerRecoveryFlush(async () => {
        try {
          const snapshot = await serializeWithReplacementPlan(document, state, async () => {
            throw new Error('De herstelplanning komt uit de voorbereide kandidaat');
          });
          const readback = await readIfcBytes(new TextEncoder().encode(snapshot.ifc));
          assert.ok(!readback.ifcSource?.buildingModel);
          assert.deepEqual(readback.tasks, reopened.tasks);
          assert.deepEqual(readback.sequences, reopened.sequences);
          confirmRecordedPending(id => id === document ? snapshot.pendingSha256 : undefined);
          verified = true;
        } catch (error) { failed = error; throw error; }
      });
      try {
        const result = await runProjectFileWrite(() => replaceWithRecoveryPending(document, candidate.sha256, {
          stageBeforeRecovery: true, replace: async ready => ready, commit: () => { assert.ok(verified); },
        }, { candidate, input: state }), () => assert.fail('Schrijfpoort bezet'));
        if (failed) throw failed;
        assert.equal(result, 'replaced');
      } finally { unregister(); }
    }
    if (action === 'duur en F5') {
      const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', input: edited, source, checkRename: true,
        document: 'volledig-model', keepRenameCandidate: true } }, new WorkerMirrors());
      assert.ok('result' in response && response.result.kind === 'merge');
      const written = response.result.prepared;
      assert.equal(written.source.renameProof?.checked, 'full');
      assert.deepEqual(mergeProblems(changeProof(stampedFixture, () => ''), changeProof(written.bytes, () => '')), []);
      await checkOpeningProof(written.bytes, true);
      await checkOpeningProof(changeProof(written.bytes, (whole, _version, digest) => whole.replace(digest,
        (digest[0] === '0' ? '1' : '0') + digest.slice(1))), false);
      await checkOpeningProof(changeProof(written.bytes, (whole, version) => whole.replace(version, 'andere-writer')), false);
    }
    if (action === 'toevoegen') {
      const verified: { candidate?: { source: IfcSource; index: StepIndex; certified: RenameIndex } } = {};
      await prepareIfcWrite(edited, source, undefined, undefined, {
        checkRename: true,
        verifiedRename: (out, index, classification) => {
          const next = out.source;
          const certified = verifyNormalizedOwnedProjection(next, index, classification,
            () => mergeIdPlan(index, classification, next.stepIds, edited.project.calendarId, next.bytes).plan);
          assert.ok(certified?.taskStructure);
          verified.candidate = { source: next, index, certified };
        },
      });
      assert.ok(verified.candidate);
      const { source: next, index, certified } = verified.candidate;
      const original = index.chunkOf(next.stepIds['task:' + task.id]);
      const args = index.argTokens(original)!.slice();
      args[1] = '#5';
      assert.equal(index.type(index.chunkOf(5)), 'IFCOWNERHISTORY');
      assert.notEqual(next.classes[index.chunkOf(5)], 1);
      const writtenAt = new Date();
      const projection = projectOwnedInput(next, certified, certified.taskStructure!, index, edited,
        { properties: new Map(), taskIds: new Set() }, writtenAt)!;
      const id = Number(index.id(original));
      const rows = projection.rows.map(row => row === original || typeof row !== 'number' && row.id === id
        ? { id, line: '#' + id + '=IFCTASK(' + args.join(',') + ');' } : row);
      assert.ok(!await placeVerifiedOwnedRows(next, certified, index, edited, { ...projection, rows }, 'task-structure', false, writtenAt),
        'Een nieuw grensdoel mag niet worden ingevoegd');
    }
    console.log('OK modelopslag ' + action);
  } finally { stopActivation(); worker.dispose(); }
}

const { store } = createAppStoreContext();
store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
await store.getState().openOpenedFile({ name: 'gebouwmodel.ifc', content: '', bytes, ref: null });
const unchanged = store.getState().ifcSource!, current = buildWriteIFCInput(store.getState(), 'merge');
const saved = await prepareIfcWrite(current, unchanged, undefined, undefined, { checkRename: true });
assert.equal(saved.source, unchanged);
const damaged = bytes.slice();
const wallName = new TextEncoder().encode('Wand A');
const found = Buffer.from(damaged).indexOf(wallName);
assert.ok(found >= 0);
damaged[found] = 66;
await assert.rejects(prepareIfcWrite(current, { ...unchanged, bytes: damaged }, undefined, undefined, { checkRename: true }),
  /andere vingerafdruk/);

const latinHeader = bytes.slice();
const headerByte = Buffer.from(latinHeader).indexOf('CoordinationView');
assert.ok(headerByte >= 0);
latinHeader[headerByte] = 233;
let stopLatinActivation = () => {};
const latinPort = new InProcessWorker();
const latinWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => latinPort });
try {
  const { store: latinStore } = createAppStoreContext({ ifcSaveCompute: latinWorker.compute, scanIfcForSave: latinWorker.scanIfcForSave });
  const latinActivation = await followActivation(latinStore, latinWorker);
  stopLatinActivation = latinActivation.stop;
  latinStore.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await latinStore.getState().openOpenedFile({ name: 'gebouwmodel-latin1.ifc', content: '', bytes: await placeFixturePlanning(latinHeader), ref: null });
  const state = latinStore.getState(), source = state.ifcSource!;
  assert.ok(await latinActivation.proof());
  const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
  state.addTask({ name: 'Taak met vreemde kop', parentId: task.parentId, position: { anchorId: task.id, where: 'below' } });
  const edited = buildWriteIFCInput(latinStore.getState(), 'merge');
  const result = await latinWorker.compute({ kind: 'merge', input: edited, source, checkRename: true }, undefined, state.activeDocumentId);
  assert.equal(result.prepared?.source.renameProof?.checked, 'task-structure');
  assert.ok(!result.prepared?.recoveryPlan, 'Een vreemde bestandskop mag de gewone herstelwriter niet vervangen');
  assert.equal(result.prepared?.bytes[headerByte], 233);
} finally { stopLatinActivation(); latinWorker.dispose(); }

const newerPlanning = readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url), 'utf8');
const olderPlanning = newerPlanning.replace("IFCWORKTIME('Standard work week',", "IFCWORKTIME('Standaard werkweek',")
  .replace("'Construction schedule v1.0'", "'Bouwplanning v1.0'");
assert.notEqual(olderPlanning, newerPlanning);
const olderBytes = new TextEncoder().encode(olderPlanning);
await store.getState().openOpenedFile({ name: 'ouder-gebouwmodel.ifc', content: '', bytes: olderBytes, ref: null });
const older = store.getState().ifcSource!;
assert.ok(older.buildingModel && older.opened);
let checkLegacyRelation: (() => Promise<void>) | undefined;
const oldTasks = older.opened.tasks;
const renamedOld = { ...older.opened, tasks: oldTasks.map((task, i) => i === oldTasks.length - 1
  ? { ...task, name: task.name + ' bewaard' } : task) };
await prepareIfcWrite(renamedOld, older, undefined, undefined, {
  checkRename: true,
  verifiedRename: (out, index, classification) => {
    const source = out.source;
    const input = source.opened!;
    const sequence = input.sequences.find(value => value.type === 'FINISH_START')!;
    const after = { ...input, sequences: input.sequences.map(value => value === sequence ? { ...value, type: 'START_START' as const } : value) };
    const intent = taskSaveIntent(input, after);
    assert.ok(intent?.kind === 'relations');
    const projection = verifyNormalizedOwnedProjection(source, index, classification,
      () => mergeIdPlan(index, classification, source.stepIds, input.project.calendarId, source.bytes).plan);
    assert.ok(projection?.taskStructure, 'Een oud gegenereerd werkweeklabel behoudt de volledige schrijversprojectie');
    const ready = renameIndex(index, classification, out.literalCalendarIds);
    checkLegacyRelation = async () => {
      const fast = await writeVerifiedRelations(source, ready, intent.edit);
      assert.equal(fast?.prepared.source.renameProof?.checked, 'relations', 'Een relatietype heeft geen volledige writerprojectie nodig');
      assert.match(new TextDecoder().decode(fast!.prepared.bytes), /IFCWORKTIME\('Standaard werkweek',/);
      assert.match(new TextDecoder().decode(fast!.prepared.bytes), /IFCWORKSCHEDULE\([^;]+,'Bouwplanning v1\.0',/);
      const reopened = await readIfcBytes(fast!.prepared.bytes);
      const oracle = await readIfcBytes((await prepareIfcWrite(after, source)).bytes);
      assert.deepEqual(reopened.sequences, oracle.sequences);
      assert.deepEqual(reopened.tasks, oracle.tasks);
      assert.deepEqual(mergeProblems(source.bytes, fast!.prepared.bytes), []);
    };
  },
});
assert.ok(checkLegacyRelation);
await checkLegacyRelation();
console.log('OK een oud gegenereerd werkweeklabel blijft behouden in de volledige projectie en bij een relatiewijziging');

checkVoltooid();
