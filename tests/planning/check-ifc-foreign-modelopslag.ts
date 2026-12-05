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
const { writeIfcProjection, writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { sha256Prefix } = await import('@/services/xerSourceArchive');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { handleIfcMirrorRequest, handleIfcSaveRequest, outputFromResult, resultFits, WorkerMirrors } =
  await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignToOpen } = await import('@/services/ifc/foreign/foreignScan');
const { mergeIdPlan, prepareIfcWrite, prepareRetainedRawAppend } = await import('@/services/ifc/foreign/mergeWriter');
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
const { appendedStepIndex, appendedSuffixIndex, checkWrittenStepTail } = await import('@/services/ifc/foreign/mergeStepLayout');
const { createWrittenStepRows, StepIndex: FlatStepIndex, retainedStepTargets, stepIndexData } = await import('@/services/ifc/foreign/stepScanner');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { classifyVerifiedSuffix, proveWrittenPlanningTail, retainedAppendClaims, validateMergeOutput } = await import('@/services/ifc/foreign/mergeValidation');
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
  const data = Uint8Array.from({ length: 193 }, (_, i) => i);
  for (const first of [0, 1, 55, 56, 63, 64, 65]) {
    const shared = sha256Prefix(data.subarray(0, first));
    for (const end of [65, 119, 120, 128, 193]) {
      const branch = shared.extend(data.subarray(first, end));
      for (const tail of [data.subarray(end), data.subarray(5, 37)]) {
        assert.equal(branch.digest(tail), createHash('sha256').update(data.subarray(0, end)).update(tail).digest('hex'));
      }
    }
  }
}

{
  const plan = { firstId: offset + 1, keep: new Map<string, number>(), reserved: new Set<number>(),
    baselineHeads: new Map<string, number>(), projectSourceId: Number(modelProject) };
  const clock = new Date('2026-01-05T00:00:01Z');
  const eager = writeIfcProjection(input, clock, plan);
  const deferred = writeIfcProjection(input, clock, plan, true);
  assert.deepEqual(deferred.lines, eager.lines);
  for (const [role, ids] of eager.emitted) assert.deepEqual(deferred.emittedId(role), ids);
  assert.deepEqual(deferred.emitted, eager.emitted);
  assert.deepEqual(deferred.taskProperties, eager.taskProperties);
}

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
  const prefixEnd = scan.index.start(scan.index.count - 1);
  const suffix = result.bytes.subarray(prefixEnd);
  const appended = appendedSuffixIndex(suffix, scan.index, rawModel, owned);
  const claims = retainedAppendClaims(scan.index, rawModel);
  assert.ok(appended);
  assert(proveWrittenPlanningTail(appended, scan.classification, claims, Number(modelProject))?.size);
  const opening = scanForeignToOpen(rawModel);
  assert.ok(opening.ok);
  const retained = prepareRetainedRawAppend(scan.index, scan.classification, rawModel, opening);
  const emittedTail = await prepareIfcWrite(plan, before.ifcSource, undefined, undefined,
    { checkRename: true, authenticatedOpening: true, sourceScan: scan, retainedAppend: retained, deferAppend: true });
  assert('finish' in emittedTail && emittedTail.checksum, 'de writer levert de index en SHA-toestand van de uitstoot');
  assert.deepEqual(emittedTail.bytes, suffix);
  const { at, checkpoint } = emittedTail.checksum;
  assert.equal(checkpoint.digest(suffix.subarray(at)), createHash('sha256').update(result.bytes).digest('hex'));
  const writtenRows = createWrittenStepRows(scan.index, owned[0].id, owned.length);
  const decoder = new TextDecoder();
  for (const { id, part } of owned) writtenRows.record(id, decoder.decode(result.bytes.subarray(index.entityStart(part), index.end(part))));
  const firstOwned = scan.index.count - 1, lastOwned = index.count - 1;
  const crossesIntoModel = new Set<number>();
  for (let part = firstOwned; part < lastOwned; part++) {
    for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) {
      const target = index.outTarget(ref);
      if (target < firstOwned) crossesIntoModel.add(target);
    }
  }
  assert(crossesIntoModel.size > 0);
  assert.deepEqual(new Set(retainedStepTargets(appended, firstOwned, lastOwned)), crossesIntoModel);
  assert.equal(retainedStepTargets(appended, firstOwned, lastOwned - 1), undefined);
  assert.deepEqual(classifyVerifiedSuffix(appended, scan.classification, rawModel, claims)?.classes, result.source.classes);
  const footer = suffix.slice();
  footer[footer.length - 2] ^= 1;
  assert.equal(appendedSuffixIndex(footer, scan.index, rawModel, owned), undefined);
  const invalidText = suffix.slice();
  const quote = invalidText.indexOf(39);
  assert(quote >= 0);
  invalidText[quote + 1] = 0xff;
  assert.equal(appendedSuffixIndex(invalidText, scan.index, rawModel, owned), undefined);
  assert.equal(checkWrittenStepTail(invalidText, scan.index, rawModel, writtenRows, retained.digest), undefined,
    'een gewijzigd UTF-8-byte komt niet overeen met de schrijversindex');
  const paddedNumber = new TextEncoder().encode(new TextDecoder().decode(suffix).replace(/#\d+=/, part => '#0' + part.slice(1)));
  assert.equal(appendedSuffixIndex(paddedNumber, scan.index, rawModel, owned), undefined);
  const flattened = new FlatStepIndex({ ...stepIndexData(appended), bytes: result.bytes });
  const outgoing = (scan: StepIndex, part: number) => Array.from({ length: scan.outEnd(part) - scan.outStart(part) }, (_, offset) => {
    const ref = scan.outStart(part) + offset;
    return [scan.outArg(ref), scan.outTarget(ref)];
  });
  const incoming = (scan: StepIndex, part: number) => Array.from({ length: scan.inEnd(part) - scan.inStart(part) }, (_, offset) => {
    const ref = scan.inStart(part) + offset;
    return [scan.inArg(ref), scan.inSource(ref)];
  });
  const comparedIndices: readonly StepIndex[] = [appended, flattened, emittedTail.index];
  for (let part = 0; part < placed.count; part++) {
    assert.equal(placed.id(part), index.id(part));
    assert.equal(placed.type(part), index.type(part));
    assert.equal(placed.start(part), index.start(part));
    assert.equal(placed.end(part), index.end(part));
    assert.deepEqual(placed.argTokens(part), index.argTokens(part));
    assert.deepEqual(appended.argTokens(part), index.argTokens(part));
    for (const tailIndex of comparedIndices) {
      assert.deepEqual([tailIndex.start(part), tailIndex.end(part), tailIndex.id(part), tailIndex.type(part)],
        [index.start(part), index.end(part), index.id(part), index.type(part)]);
      assert.deepEqual(outgoing(tailIndex, part), outgoing(index, part));
      assert.deepEqual(incoming(tailIndex, part), incoming(index, part));
    }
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
  assert.equal(appendedSuffixIndex(missing.subarray(prefixEnd), scan.index, rawModel, owned), undefined);
  const other = altered(wall);
  assert.equal(checkWrittenStepTail(other.subarray(prefixEnd), scan.index, rawModel, writtenRows, retained.digest), undefined,
    'een gewijzigd behouden doel komt niet overeen met de schrijversindex');
  assert.ok(checkWrittenStepTail(suffix, scan.index, rawModel, writtenRows, retained.digest));
  const otherIndex = appendedStepIndex(other, scan.index, rawModel, owned);
  assert.ok(otherIndex);
  const otherSuffix = appendedSuffixIndex(other.subarray(prefixEnd), scan.index, rawModel, owned);
  assert.ok(otherSuffix);
  assert.equal(proveWrittenPlanningTail(otherSuffix, scan.classification, claims, Number(modelProject)), undefined);
  assert.equal(classifyVerifiedSuffix(otherSuffix, scan.classification, rawModel, claims), undefined);
  assert(validateMergeOutput(scan.index, scan.classification, rawModel, other, { placedIndex: otherIndex }).problems
    .some(problem => problem.includes('extra niet-P-stuk')), 'een verwijzing naar het verkeerde behouden object breekt de uitvoercontrole');

  const cleanResult = validateMergeOutput(scan.index, scan.classification, rawModel, result.bytes, { placedIndex: placed });
  assert.deepEqual(cleanResult.problems, []);
  assert.equal(cleanResult.appendedAt, scan.index.count - 1);
  const damagedModel = rawModel.slice();
  damagedModel[Buffer.from(damagedModel).indexOf('Wand A')] = 66;
  assert.equal(appendedSuffixIndex(suffix, scan.index, damagedModel, owned), undefined);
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
  const duplicateSuffix = appendedSuffixIndex(duplicate.subarray(prefixEnd), scan.index, rawModel, owned);
  assert.ok(duplicateSuffix);
  assert.equal(proveWrittenPlanningTail(duplicateSuffix, scan.classification, claims, Number(modelProject)), undefined);
  assert.equal(classifyVerifiedSuffix(duplicateSuffix, scan.classification, rawModel, claims), undefined);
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
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const port = new InProcessWorker();
    ports.push(port);
    return port;
  } });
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
    const port = ports[0];
    const preparations = () => ports.flatMap(port => port.requests as IfcSaveWorkerRequest[])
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
    const job = { kind: 'merge', document: activeDocumentId, source: ifcSource,
      input: buildWriteIFCInput(store.getState(), 'merge'), checkRename: true, keepRenameCandidate: true } as const;
    const thinJob = { kind: 'merge', document: activeDocumentId, openingSha256: ifcSource.sha256, input: job.input,
      checkRename: true, keepRenameCandidate: true } as const;
    const wrong = await handleIfcSaveRequest({ id: 803, job: { ...thinJob, openingSha256: '0'.repeat(64) } }, port.mirrors, true);
    assert.deepEqual(wrong.response, { id: 803, mirrorMissing: true });
    const oracle = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__;
    globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ = false;
    const { response, transfer } = await handleIfcSaveRequest({ id: 804, job: thinJob }, port.mirrors, true)
      .finally(() => { globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ = oracle; });
    assert.ok('result' in response && response.result.kind === 'merge');
    assert.ok(response.result.appendPrefix, 'de worker stuurt alleen de bijgeschreven stukken terug');
    assert.deepEqual(transfer, [response.result.prepared.bytes.buffer]);
    const wire = structuredClone(response.result, { transfer });
    assert.ok(resultFits(job, wire));
    assert.ok(!resultFits(job, { ...wire, appendPrefix: wire.appendPrefix! - 1 }), 'de grens moet uit de oorspronkelijke index komen');
    const candidate = outputFromResult(job, wire).prepared!;
    const written = candidate.bytes;
    assert.deepEqual(written.subarray(0, wire.appendPrefix), rawModel.subarray(0, wire.appendPrefix));
    assert.equal(createHash('sha256').update(written).digest('hex'), candidate.sha256);
    assert(carriesPlanningStamp(written), 'de eerste eigen planning bewaart de WBS-keuze en krijgt een stempel');
    assert.ok(candidate.recoveryPlan?.snapshot, 'de eerste bewezen plaatsing draagt een herstelprojectie zonder modelobjecten');
    const expected = await readIfcBytes(written);
    const recoverySource = store.getState();
    let stagingStarted = false, committed = false;
    let recoveryFailure: unknown;
    const unregister = registerRecoveryFlush(async () => {
      if (committed) return;
      try {
        assert(stagingStarted, 'staging wacht niet op de herstelprojectie');
        const snapshot = await serializeWithReplacementPlan(activeDocumentId, recoverySource, async () => {
          throw new Error('De eerste herstelprojectie komt uit de bewaakte uitvoer');
        });
        const restored = await readIfcBytes(new TextEncoder().encode(snapshot.ifc));
        assert.ok(!restored.ifcSource?.buildingModel);
        assert.deepEqual(restored.tasks, expected.tasks);
        assert.deepEqual(restored.sequences, expected.sequences);
        confirmRecordedPending(id => id === activeDocumentId ? snapshot.pendingSha256 : undefined);
      } catch (error) {
        recoveryFailure = error;
        throw error;
      }
    });
    try {
      const outcome = await runProjectFileWrite(() => replaceWithRecoveryPending(activeDocumentId, candidate.sha256, {
        stageBeforeRecovery: true,
        replace: ready => {
          stagingStarted = true;
          return ready;
        },
        commit: () => { committed = true; },
      }, { candidate, input: recoverySource }), () => assert.fail('Schrijfpoort bezet'));
      if (recoveryFailure) throw recoveryFailure;
      assert.equal(outcome, 'replaced');
      assert(committed);
    } finally { unregister(); }
    const stagedJob = { ...job, placeThenPrepare: true, keepRenameCandidate: true } as const;
    const cancelled = (await worker.compute(stagedJob, undefined, activeDocumentId)).prepared;
    assert.ok(cancelled?.finishAfterPlacement && port.mirrors.pendingAppends.has(activeDocumentId));
    const pending = port.mirrors.pendingAppends.get(activeDocumentId);
    const activeBytes = kept.bytes.byteLength;
    await worker.compute({ kind: 'writer', input: buildWriteIFCInput(store.getState(), 'merge') }, undefined, activeDocumentId);
    const modelCopy = (await worker.compute({ ...job, keepRenameCandidate: undefined, exportCopy: true }, undefined, activeDocumentId)).prepared;
    assert.ok(modelCopy && (await readIfcBytes(modelCopy.bytes)).ifcSource?.buildingModel);
    assert.equal(port.sentBack.at(-1)?.byteLength, 0, 'De volledige kopie draagt de uitvoerbytes over.');
    assert.equal(port.mirrors.pendingAppends.get(activeDocumentId), pending, 'Beide exports laten het uitgestelde plaatsingsbewijs staan.');
    assert.equal(port.mirrors.sourceScans.get(activeDocumentId), kept);
    assert.equal(kept.bytes.byteLength, activeBytes, 'De bronbytes blijven beschikbaar in de worker.');
    const closedMirrors = new WorkerMirrors();
    closedMirrors.sourceScans.set(activeDocumentId, kept);
    const closing = handleIfcSaveRequest({ id: 807, job: { ...thinJob, placeThenPrepare: true } }, closedMirrors, true);
    handleIfcMirrorRequest({ forget: activeDocumentId }, closedMirrors);
    const closed = (await closing).response;
    assert.ok('result' in closed && closed.result.kind === 'merge');
    assert.ok(!closedMirrors.pendingAppends.has(activeDocumentId) && !closedMirrors.sourceScans.has(activeDocumentId),
      'Sluiten tijdens de plaatsingsberekening laat geen uitgestelde kandidaat terugkeren.');
    worker.compute.finishRename?.(activeDocumentId);
    await port.mirror(port.mirrorRequests.at(-1)!);
    assert.ok(!port.mirrors.pendingAppends.has(activeDocumentId));
    assert.equal(port.mirrors.sourceScans.get(activeDocumentId), kept);
    const staged = (await worker.compute(stagedJob, undefined, activeDocumentId)).prepared;
    assert.ok(staged?.finishAfterPlacement);
    const placed = await staged.finishAfterPlacement();
    assert.equal(placed.source.sha256, placed.sha256);
    const tasks = job.input.tasks.map((task, i) => i === 0 ? { ...task, name: task.name + ' na plaatsing' } : task);
    const afterPlacement = { ...job, source: placed.source, keepRenameCandidate: undefined, input: { ...job.input, tasks } };
    const uncommitted = await worker.compute(afterPlacement, undefined, activeDocumentId);
    assert.equal(uncommitted.prepared?.source.renameProof?.checked, 'full');
    worker.compute.finishRename?.(activeDocumentId, placed.source);
    const confirmed = await worker.compute(afterPlacement, undefined, activeDocumentId);
    assert.ok(confirmed.prepared?.source.renameProof && confirmed.prepared.source.renameProof.checked !== 'full');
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
    await store.getState().openOpenedFile({ name: 'ongepland-vervangen.ifc', content: '', bytes: written, ref: null });
    assert.ok(await activation.proof());
    const replaced = store.getState();
    const live = ports.at(-1)!;
    assert.ok(!live.terminated && live.mirrors.sourceScans.has(replaced.activeDocumentId));
    store.setState({ ifcSource: { ...replaced.ifcSource! } });
    await live.mirror(live.mirrorRequests.at(-1)!);
    assert.equal(live.mirrors.sourceScans.has(replaced.activeDocumentId), false,
      'Een vervangen documentbron geeft de vastgehouden openingsscan in de worker vrij.');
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

async function checkOpeningProof(file: Uint8Array, expectedProof: boolean) {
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
    assert.equal(ready, expectedProof);
    assert.equal(commands().some(request => 'job' in request && request.job.kind === 'merge'), false,
      'Het openingsbewijs draait geen volledige merge');
    if (!ready) return;
    const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
    state.updateTask(task.id, { name: task.name + ' aangepast' });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const result = await worker.compute({ kind: 'merge', input, source, checkRename: true, keepRenameCandidate: true },
      undefined, state.activeDocumentId);
    assert.equal(result.prepared?.source.renameProof?.checked, 'rename', 'De eerste bewerking na heropenen gebruikt het bronbewijs');
    const renames = commands().filter(request => 'rename' in request);
    assert.equal(renames.length, 1);
    assert.ok('opening' in renames[0].rename && renames[0].rename.openingSha256 === source.sha256
      && renames[0].rename.openingSchemaName === source.schemaName,
      'De lopende worker ontvangt het bronbewijs van de opening zonder een kopie van bron of index.');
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
    const { placedPlanningInOrder } = await import('@/services/ifc/foreign/mergeWriter');
    const { provenOracleRefusal } = await import('./provenOracle');
    const decode = new TextDecoder(), encode = new TextEncoder();
    const actualText = decode.decode(afterCombined!.bytes);
    const omittedText = actualText.replace(
      /^(#\d+=IFCTASK\([^\r\n]*?)'Naam met projectwijziging'/m, "$1'" + task.name + " aangepast'");
    assert.notEqual(omittedText, actualText);
    const omitted = encode.encode(omittedText);
    const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
    assert.equal(placedPlanningInOrder(scanForeignStep(afterCombined!.bytes), combined, afterCombined!.source.stepIds), true);
    assert.equal(await provenOracleRefusal(next.source, afterCombined!), undefined);
    assert.ok(await provenOracleRefusal(next.source, afterCombined!, omitted), 'Een gewijzigde projectnaam bewijst de weggelaten taaknaam niet.');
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
    const asked = retained.planning;
    const held = 'source' in asked ? asked : ports.flatMap(port => [...port.mirrors.provenCandidates.values()]).find(value => value.id === asked.opening);
    assert.ok(held && held.source.sha256 === afterCombined!.source.sha256, 'De laatste opslag verwijst naar de vastgehouden kandidaat van de vorige');
    const { source: base, index: layout } = held;
    const { scan: scanned } = tellendeOpeningsscan(base);
    const original = scanned.index;
    const projected = projectOwnedInput(base, layout, layout.taskStructure!, original, catalog,
      { properties: new Map(), taskIds: new Set() }, new Date())!;
    const relation = projected.emitted.get('_rel_structmeta');
    const wall = Array.from({ length: original.count }, (_, part) => part).find(part => original.type(part) === 'IFCWALL');
    assert.ok(typeof relation === 'number' && wall !== undefined);
    const malicious = projected.rows.map(row => typeof row !== 'number' && row.id === relation ? { ...row,
      line: replaceRefsOutsideText(row.line, id => id === layout.recoveryPlan?.project ? '#' + original.id(wall) : undefined),
    } : row);
    assert.notDeepEqual(malicious, projected.rows);
    assert.equal(await placeVerifiedOwnedRows(base, layout, original, catalog,
      { ...projected, rows: malicious }, 'planning', false), undefined, 'Een structuurset mag niet naar een vreemd modelobject wijzen.');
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
const unstampedFixture = changeProof(stampedFixture, () => '');
await checkOpeningProof(unstampedFixture, true);
const nonCanonicalPlanning = new TextDecoder().decode(unstampedFixture).replace('=IFCTASK(', '=IFCTASK( ');
assert.notEqual(nonCanonicalPlanning, new TextDecoder().decode(unstampedFixture));
await checkOpeningProof(new TextEncoder().encode(nonCanonicalPlanning), false);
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
      const projection = projectOwnedInput(next, certified, certified.taskStructure!, index, edited,
        { properties: new Map(), taskIds: new Set() }, new Date())!;
      const id = Number(index.id(original));
      const rows = projection.rows.map(row => row === original || typeof row !== 'number' && row.id === id
        ? { id, line: '#' + id + '=IFCTASK(' + args.join(',') + ');' } : row);
      assert.ok(!await placeVerifiedOwnedRows(next, certified, index, edited, { ...projection, rows }, 'task-structure', false),
        'Een nieuw grensdoel mag niet worden ingevoegd');
    }
    console.log('OK modelopslag ' + action);
  } finally { stopActivation(); worker.dispose(); }
}

type OpeningSabotage = (scans: InstanceType<typeof WorkerMirrors>['sourceScans'], document: string) => void;
const provenKinds = { hernoemen: 'rename', 'duur en F5': 'taskTimes', verplaatsen: 'taskStructure', relatievertraging: 'relations' } as const;
async function provenOpeningSave(action: keyof typeof provenKinds, sabotage?: OpeningSabotage) {
  reseed(806);
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const port = new InProcessWorker();
    ports.push(port);
    return port;
  } });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'identiteit.ifc', content: '', bytes: stampedFixture, ref: null });
    assert.ok(await activation.proof(), action);
    const state = store.getState(), source = state.ifcSource!, document = state.activeDocumentId;
    const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
    if (action === 'hernoemen') state.updateTask(task.id, { name: 'Hernoemd via de openingsscan' });
    else if (action === 'verplaatsen') state.moveTask(task.id, task.parentId, 3);
    else if (action === 'duur en F5') {
      state.updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 2 } });
      store.getState().runCPM();
    } else {
      const { id, lagDays } = state.sequences[0];
      assert.ok(state.updateSequence(id, { lagDays: (lagDays ?? 0) + 2 }));
    }
    sabotage?.(ports[0].mirrors.sourceScans, document);
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const prepared = (await worker.compute({ kind: 'merge', input, source, checkRename: true }, undefined, document)).prepared!;
    const key = provenKinds[action];
    const asked = ports.flatMap(port => port.requests as IfcSaveWorkerRequest[]).flatMap(request =>
      key in request ? [(request as unknown as Record<typeof key, object>)[key]] : []);
    return { prepared, held: asked.filter(identity => 'opening' in identity).length, full: asked.filter(identity => !('opening' in identity)).length };
  } finally { stopActivation(); worker.dispose(); }
}
const sabotages: Readonly<Record<string, OpeningSabotage>> = {
  'andere SHA-256': (scans, document) => { const scan = scans.get(document)!; scans.set(document, { ...scan, sha256: '0'.repeat(64) }); },
  'ander openings-id': (scans, document) => { const scan = scans.get(document)!; scans.set(document, { ...scan, id: scan.id + 1 }); },
  'ander schema': (scans, document) => {
    const scan = scans.get(document)!, held = scan.openingRename!;
    scans.set(document, { ...scan, openingRename: { ...held, source: { ...held.source, schemaName: 'IFC2X3' } } });
  },
  'scan vergeten': (scans, document) => { scans.delete(document); },
};
for (const action of Object.keys(provenKinds) as (keyof typeof provenKinds)[]) {
  const held = await provenOpeningSave(action);
  assert.deepEqual([held.held, held.full], [1, 0], `${action}: de bewezen soort verwijst naar de openingsscan in de worker`);
  for (const [label, sabotage] of Object.entries(sabotages)) {
    const fallback = await provenOpeningSave(action, sabotage);
    assert.deepEqual([fallback.held, fallback.full], [1, 1], `${action}, ${label}: één poging op de scan, dan de volledige identiteit`);
    assert.equal(fallback.prepared.source.renameProof?.checked, held.prepared.source.renameProof?.checked, `${action}, ${label}`);
    assert.equal(Buffer.compare(fallback.prepared.bytes, held.prepared.bytes), 0, `${action}, ${label}: dezelfde bytes als via de scan`);
  }
}
console.log('OK bewezen soorten via de openingsscan; een andere SHA-256, id, schema of een vergeten scan valt terug op de volledige identiteit');

type HeldStep = 'gewoon' | 'oudere kandidaat' | 'worker gestopt' | 'worker gestopt vóór de kopie';
type HeldEvent = 'vergeten' | 'sluiten' | 'vervangen' | 'tabbladwissel' | 'worker stopt' | 'annuleren';
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 1)); };
async function heldCandidateSaves(step: HeldStep, event?: HeldEvent) {
  reseed(807);
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const port = new InProcessWorker();
    ports.push(port);
    return port;
  } });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'vastgehouden.ifc', content: '', bytes: stampedFixture, ref: null });
    assert.ok(await activation.proof());
    const document = store.getState().activeDocumentId;
    let source = store.getState().ifcSource!;
    const candidates = () => ports.at(-1)!.mirrors.provenCandidates;
    const saveWith = async (edit: () => void) => {
      edit();
      const input = buildWriteIFCInput(store.getState(), 'merge');
      const before = ports.flatMap(port => port.requests).length;
      const prepared = (await worker.compute({ kind: 'merge', input, source, checkRename: true, keepRenameCandidate: true }, undefined, document)).prepared!;
      const asked = ports.flatMap(port => port.requests as IfcSaveWorkerRequest[]).slice(before).filter(request => !('job' in request) && !('copyCandidate' in request))
        .flatMap(request => Object.values(request).filter((value): value is object => typeof value === 'object' && value !== null && 'document' in value));
      const guarded = ports.flatMap(port => port.requests as IfcSaveWorkerRequest[]).slice(before).filter(request => 'job' in request).length;
      return { prepared, held: asked.filter(identity => 'opening' in identity).length, full: asked.filter(identity => 'source' in identity).length, guarded };
    };
    const task = (id: string) => store.getState().tasks.find(value => value.id === id)!;
    const first = await saveWith(() => store.getState().updateTask('bm-leaf-0', { name: 'Eerste opslag' }));
    assert.deepEqual([first.held, first.full, first.guarded, ports.length], [1, 0, 0, 1], `${step}: de eerste opslag via de openingsscan`);
    assert.ok(!ports[0]!.terminated, `${step}: de worker blijft na een bewezen opslag met kandidaat`);
    assert.equal(candidates().size, 1, `${step}: één kandidaat per document`);
    assert.ok(!ports[0]!.mirrors.sourceScans.has(document), `${step}: de openingsscan is vervangen door de kandidaat`);
    worker.compute.finishRename!(document, first.prepared.source);
    source = first.prepared.source;
    const older = candidates().get(document)!;
    if (event) {
      if (event === 'annuleren') {
        const cancelled = await saveWith(() => store.getState().updateTask('bm-leaf-1', { name: 'Geannuleerd' }));
        assert.equal(candidates().size, 1, `${event}: nog steeds één kandidaat per document`);
        worker.compute.finishRename!(document, undefined, cancelled.prepared.source);
      } else if (event === 'vergeten') worker.forget(document);
      else if (event === 'worker stopt') worker.dispose();
      else if (event === 'tabbladwissel') store.getState().newDocument();
      else if (event === 'sluiten') { store.getState().newDocument(); assert.ok(store.getState().closeDocument(document)); }
      else store.getState().newProject();
      await settle();
      const port = ports[0]!;
      assert.ok(port.terminated || !port.mirrors.provenCandidates.has(document), `${event}: de worker houdt de kandidaat niet meer vast`);
      assert.ok(port.terminated || port.mirrors.provenCandidates.size === 0, `${event}: geen kandidaat blijft achter`);
      return undefined;
    }
    const second = await saveWith(() => store.getState().updateTask('bm-leaf-1', { name: 'Tweede opslag' }));
    assert.deepEqual([second.held, second.full, second.guarded, ports.length], [1, 0, 0, 1], `${step}: de tweede opslag verwijst naar de kandidaat van de eerste`);
    worker.compute.finishRename!(document, second.prepared.source);
    source = second.prepared.source;
    if (step === 'worker gestopt vóór de kopie') ports[0]!.fail('De worker stierf vóór de kopie van de kandidaat');
    await settle();
    if (step === 'oudere kandidaat') {
      const token = candidates().get(document)!.id;
      candidates().set(document, { ...older, id: token });
    } else if (step === 'worker gestopt') {
      ports[0]!.fail('De worker stierf tussen twee opslagen');
      await settle();
    }
    const third = await saveWith(() => store.getState().updateTask(task('bm-leaf-2').id, { name: 'Derde opslag' }));
    return { first, second, third, ports: ports.length };
  } finally { stopActivation(); worker.dispose(); }
}
const steady = (await heldCandidateSaves('gewoon'))!;
assert.deepEqual([steady.third.held, steady.third.full, steady.third.guarded, steady.ports], [1, 0, 0, 1], 'de derde opslag verwijst naar de kandidaat van de tweede');
assert.ok(steady.third.prepared.source.renameProof?.checked === 'rename', 'de derde opslag is een bewezen hernoeming');
const stale = (await heldCandidateSaves('oudere kandidaat'))!;
assert.deepEqual([stale.third.held, stale.third.full, stale.third.guarded], [1, 1, 0], 'een oudere kandidaat onder hetzelfde id valt terug op de volledige identiteit uit de kopie');
assert.equal(Buffer.compare(stale.third.prepared.bytes, steady.third.prepared.bytes), 0, 'een oudere kandidaat: dezelfde bytes als de vastgehouden kandidaat');
const restarted = (await heldCandidateSaves('worker gestopt'))!;
assert.deepEqual([restarted.third.held, restarted.third.full, restarted.third.guarded, restarted.ports], [0, 1, 0, 2], 'een gestopte worker: de volledige identiteit uit de kopie aan een nieuwe worker');
assert.equal(Buffer.compare(restarted.third.prepared.bytes, steady.third.prepared.bytes), 0, 'een gestopte worker: dezelfde bytes');
const early = (await heldCandidateSaves('worker gestopt vóór de kopie'))!;
assert.deepEqual([early.third.held, early.third.full, early.third.guarded, early.ports], [0, 0, 1, 2], 'een worker die stopt vóór de kopie: de bewaakte merge in een nieuwe worker');
assert.equal(Buffer.compare(early.third.prepared.bytes, steady.third.prepared.bytes), 0, 'een worker die stopt vóór de kopie: dezelfde bytes');
for (const event of ['vergeten', 'sluiten', 'vervangen', 'tabbladwissel', 'worker stopt', 'annuleren'] as const) await heldCandidateSaves('gewoon', event);
console.log('OK de worker houdt na een bewezen opslag één kandidaat per document vast; een andere identiteit of een gestopte worker valt terug met dezelfde bytes, en vergeten, sluiten, vervangen, een tabbladwissel, stoppen en annuleren geven haar vrij');

{
  reseed(807);
  const idles: (() => void)[] = [];
  let holdBind: ((release: () => void) => void) | undefined;
  class BindingPort extends InProcessWorker {
    override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      if (!('bindOpening' in (message as IfcSaveWorkerRequest)) || !holdBind) return super.postMessage(message, options);
      const notify = holdBind;
      holdBind = undefined;
      notify(() => super.postMessage(message, options));
    }
  }
  const ports: BindingPort[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, idle: run => { idles.push(run); }, createWorker: () => {
    const port = new BindingPort();
    ports.push(port);
    return port;
  } });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'kopie-tijdens-binding.ifc', content: '', bytes: stampedFixture, ref: null });
    assert.ok(await activation.proof());
    const document = store.getState().activeDocumentId;
    store.getState().updateTask('bm-leaf-0', { name: 'Opslag vóór de binding' });
    const saved = (await worker.compute({ kind: 'merge', input: buildWriteIFCInput(store.getState(), 'merge'), source: store.getState().ifcSource!,
      checkRename: true, keepRenameCandidate: true }, undefined, document)).prepared!;
    worker.compute.finishRename!(document, saved.source);
    assert.equal(idles.length, 1, 'Het bevestigen plant de kopie van de kandidaat op een rustig moment');
    const { store: other } = createAppStoreContext();
    other.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await other.getState().openOpenedFile({ name: 'tweede-model.ifc', content: '', bytes: stampedFixture, ref: null });
    const second = other.getState().ifcSource!;
    assert.ok(await worker.scanIfcForSave!(second.bytes));
    const held = new Promise<() => void>(resolve => { holdBind = resolve; });
    const binding = worker.bindOpeningSource!('tweede-model', second);
    const release = await held;
    for (const run of idles.splice(0)) run();
    await settle();
    const copies = () => ports.flatMap(port => port.requests as IfcSaveWorkerRequest[]).filter(request => 'copyCandidate' in request).length;
    assert.equal(copies(), 0, 'De kopie wacht op de lopende openingsbinding');
    release();
    const outcome = await Promise.race([binding.then(() => 'klaar'), new Promise(resolve => setTimeout(() => resolve('hangt'), 2_000))]);
    assert.equal(outcome, 'klaar', 'De openingsbinding komt terug terwijl een kopie wacht');
    await settle();
    assert.equal(copies(), 1, 'Na de binding volgt de kopie van de kandidaat');
    assert.equal(ports.length, 1);
  } finally { stopActivation(); worker.dispose(); }
  console.log('OK een kopie van de kandidaat wacht op een lopende openingsbinding, en de binding komt terug');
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
