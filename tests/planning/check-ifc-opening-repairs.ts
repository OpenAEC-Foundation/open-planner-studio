import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceAnchorDate } from '@/engine/externalLinks';
import { readIFC } from '@/services/ifc/ifcReader';
import { ifcGuid, ifcGuid128, ifcObjectSeed, writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { withRecoveryIdentities } from '@/services/recovery/recoveryIdentity';
import { readIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { readForeignIfcxPlanning } from '@/services/ifc/ifcx/foreignPlanning';
import { ATTRIBUTE } from '@/services/ifc/ifcx/profile';
import { pathOfGlobalId } from '@/services/ifc/ifcx/identityPath';
import { serializeIfcx, type IfcxDocument } from '@/services/ifc/ifcx/projection';
import { MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { resetPlanOnlyAsker, setPlanOnlyAsker } from '@/services/ifc/planOnlyQuestion';
import { buildWriteIFCInput } from '@/services/documentData';
import { candidateFromIfcText } from '@/state/dependentCandidates';
import { readExternalSource } from '@/state/externalSource';
import { payloadFromInput, recoveryInputFromParsed } from '@/state/documentContract';
import { prepareLoadedPayload } from '@/state/documentActivation';
import { readRecoveryDocument, rewritesSnapshot } from '@/state/readRecoveryDocument';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { openInStore } from './ifcAppRoute';
import { withBonsaiWorkWeek } from './ifcBonsaiPin';
import { openAt, saveAs as saveFileAs } from './recoveryIdentityFixture';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

installDeterminism();
const encode = (text: string) => new TextEncoder().encode(text);
const clock = new Date('2026-11-30T12:00:00Z');
const both = { ifcForeignContent: true };
const datumgevallen = Uint8Array.from(readFileSync('tests/fixtures/ifcx/eigen/datumgevallen.ifcx'));
const input = readIfcx(datumgevallen);
const [a, b, child, other] = input.tasks;
a.childIds = [child.id];
child.parentId = a.id;
input.sequences = [];
const firstGuid = input.ifcGlobalIds![ifcObjectSeed('task', a.id)];
const secondGuid = input.ifcGlobalIds![ifcObjectSeed('task', b.id)];
const cleanStep = writeIFCWithChoices(input, clock).content;
const stepIndex = scanForeignStep(encode(cleanStep));
const taskStepId = (id: string) => {
  for (let i = 0; i < stepIndex.count; i++) {
    if (stepIndex.type(i) === 'IFCTASK' && stepIndex.globalId(i) === input.ifcGlobalIds![ifcObjectSeed('task', id)]) return stepIndex.id(i);
  }
  throw new Error(`Taak ${id} ontbreekt`);
};
const extraNest = `#90000=IFCRELNESTS('${ifcGuid128('extra-ouder')}',$,$,$,#${taskStepId(other.id)},(#${taskStepId(child.id)}));`;
const stepWithBoth = cleanStep.replace('DATA;\n', `DATA;\n${extraNest}\n`)
  .replace(`IFCTASK('${secondGuid}'`, `IFCTASK('${firstGuid}'`);
const modelSource = { fileName: 'model.ifcx', sha256: 'a'.repeat(64) };
const modelPlan = writeIfcx({ ...input, modelSource }, clock);
const damagedIfcx: IfcxDocument = JSON.parse(modelPlan);
const aPath = pathOfGlobalId(firstGuid), bPath = pathOfGlobalId(secondGuid);
const otherPath = pathOfGlobalId(input.ifcGlobalIds![ifcObjectSeed('task', other.id)]);
const childEntry = damagedIfcx.data.find(e => e.attributes[ATTRIBUTE.opsTask]?.id === child.id)!;
const changedIfcx: IfcxDocument = {
  ...damagedIfcx,
  data: damagedIfcx.data.map(entry => {
    if (entry.path === bPath) return { ...entry, path: aPath };
    if (entry !== childEntry) return entry;
    return { ...entry, attributes: {
      ...entry.attributes,
      [ATTRIBUTE.activity]: { ...entry.attributes[ATTRIBUTE.activity], parent: otherPath },
      [ATTRIBUTE.opsTask]: { ...entry.attributes[ATTRIBUTE.opsTask], parent: aPath },
    } };
  }),
};
const foreignIfcx: IfcxDocument = {
  ...changedIfcx,
  header: { ...changedIfcx.header, id: 'urn:voorbeeld:planning:2257' },
  data: changedIfcx.data.map(entry => entry.path === childEntry.path ? {
    ...entry, attributes: {
      ...entry.attributes,
      [ATTRIBUTE.activity]: { ...entry.attributes[ATTRIBUTE.activity], parent: aPath },
      [ATTRIBUTE.opsTask]: { ...entry.attributes[ATTRIBUTE.opsTask], parent: otherPath },
    },
  } : entry),
};

type Store = Awaited<ReturnType<typeof openInStore>>['store'];
const stateOf = (store: Store) => store.getState().tasks.map(task => ({
  id: task.id, name: task.name, parent: task.parentId, children: task.childIds,
  guid: store.getState().ifcGlobalIds?.[ifcObjectSeed('task', task.id)],
}));
const notices = (store: Store) => store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.ifcPlanningRepaired');
let failures = 0;
async function check(name: string, run: () => Promise<void>) {
  try { await run(); console.log(`OK  ${name}`); }
  catch (error) { failures++; console.error(`XX  ${name}`, error); }
}

for (const [name, bytes, flags] of [
  ['hersteld-off.ifc', encode(stepWithBoth), {}],
  ['hersteld-on.ifc', encode(stepWithBoth), both],
  ['hersteld.ifcx', encode(serializeIfcx(changedIfcx)), both],
  ['hersteld-extern.ifcx', encode(serializeIfcx(foreignIfcx)), both],
] as const) {
  await check(`${name}: één melding, dezelfde ouder en GlobalId na beide opslagvormen`, async () => {
    const { store } = await openInStore(bytes, name, flags);
    const state = store.getState();
    const rows = stateOf(store);
    assert.ok(state.isDirty);
    assert.equal(notices(store).length, 1);
    const details = notices(store)[0].detailLines!;
    const global = details.find(detail => detail.messageKey === 'notifications.ifcRepairedTaskGlobalId');
    const parent = details.find(detail => detail.messageKey === 'notifications.ifcRepairedTaskParent');
    const repairedGuid = ifcGuid128(`task-globalid-repair:${firstGuid}:2:0`);
    assert.deepEqual(global?.params, { task: b.name, from: firstGuid, to: repairedGuid });
    assert.deepEqual(parent?.params, { task: child.name, parent: a.name });
    assert.equal(rows.find(row => row.id === a.id)?.guid, firstGuid);
    assert.equal(rows.find(row => row.id === b.id)?.guid, repairedGuid);
    assert.equal(rows.find(row => row.id === child.id)?.parent, a.id);
    assert.deepEqual(rows.find(row => row.id === a.id)?.children, [child.id]);
    assert.deepEqual(rows.find(row => row.id === other.id)?.children, []);
    assert.deepEqual(stateOf((await openInStore(bytes, name, flags)).store), rows);
    const saved = buildWriteIFCInput(state, 'planOnly');
    for (const [ext, out] of [
      ['ifc', writeIFCWithChoices(saved, clock).content],
      ['ifcx', writeIfcx({ ...saved, ...state.ifcxReferences }, clock)],
    ] as const) {
      const { store: back } = await openInStore(encode(out), `opgeslagen.${ext}`, both);
      assert.deepEqual(stateOf(back), rows);
      assert.equal(notices(back).length, 0);
      assert.equal(back.getState().isDirty, false);
    }
  });
}

await check('een externe bron en een afhankelijke kandidaat tonen dezelfde herstelde taakboom', async () => {
  const parsed = await readExternalSource('bron.ifc', { readTextFile: async () => stepWithBoth, readFile: async () => encode(stepWithBoth) });
  const candidate = await candidateFromIfcText('bron.ifc', stepWithBoth);
  assert.deepEqual(parsed.ifcPlanningRepairs, candidate?.ifcPlanningRepairs);
  assert.equal(parsed.ifcPlanningRepairs?.length, 2);
  for (const tasks of [parsed.tasks, candidate!.tasks]) {
    const dependentChild = tasks.find(task => task.id === child.id);
    const dependentParent = tasks.find(task => task.id === a.id);
    assert.ok(dependentChild && 'parentId' in dependentChild);
    assert.ok(dependentParent && 'childIds' in dependentParent);
    assert.equal(dependentChild.parentId, a.id);
    assert.deepEqual(dependentParent.childIds, [child.id]);
  }
});

await check('onbeschadigd eigen IFCX blijft bytegelijk bij dezelfde schrijfklok', async () => {
  const { store } = await openInStore(encode(modelPlan), 'gezond.ifcx', both);
  assert.equal(store.getState().isDirty, false);
  assert.equal(notices(store).length, 0);
  assert.equal(writeIfcx(readIfcx(encode(modelPlan)), clock), modelPlan);
});

await check('de IFCX-lezer geeft ook rechtstreeks schrijfbare identiteiten en paden terug', async () => {
  const parsed = readIfcx(encode(serializeIfcx(changedIfcx)));
  assert.equal(parsed.ifcPlanningRepairs?.length, 2);
  const roundTrip = readIfcx(encode(writeIfcx(parsed, clock)));
  assert.equal(roundTrip.ifcPlanningRepairs, undefined);
  assert.deepEqual(roundTrip.ifcGlobalIds, parsed.ifcGlobalIds);
});

await check('een gedeeltelijke vreemde IFCX-bijdrage werkt dezelfde taak bij', async () => {
  const updatedName = 'Gewijzigde activiteit uit bijdrage';
  const original = damagedIfcx.data.find(entry => entry.path === aPath)!;
  for (const privateFields of [{}, { id: 'id-uit-bijdrage', name: updatedName }]) {
    const contribution: IfcxDocument = {
      ...damagedIfcx, header: foreignIfcx.header,
      data: [...damagedIfcx.data, { path: aPath, attributes: {
        [ATTRIBUTE.activity]: { ...original.attributes[ATTRIBUTE.activity], name: updatedName },
        [ATTRIBUTE.opsTask]: privateFields,
      } }],
    };
    const { store } = await openInStore(encode(serializeIfcx(contribution)), 'bijdrage.ifcx', both);
    assert.equal(store.getState().tasks.length, input.tasks.length);
    const task = store.getState().tasks.find(t => t.name === updatedName)!;
    assert.ok(task);
    assert.equal(store.getState().ifcGlobalIds?.[ifcObjectSeed('task', task.id)], firstGuid);
    assert.equal(notices(store).length, 0);
  }
});

await check('een volgende volledige IFCX-bijdrage blijft bij dezelfde herstelde taak', async () => {
  const second = foreignIfcx.data.find(entry => entry.attributes[ATTRIBUTE.opsTask]?.id === b.id)!;
  const name = 'Tweede bijdrage voor dezelfde taak';
  const source: IfcxDocument = {
    ...foreignIfcx,
    data: [...foreignIfcx.data, { ...second, attributes: {
      ...second.attributes,
      [ATTRIBUTE.activity]: { ...second.attributes[ATTRIBUTE.activity], name },
      [ATTRIBUTE.opsTask]: { ...second.attributes[ATTRIBUTE.opsTask], name },
    } }],
  };
  const { store } = await openInStore(encode(serializeIfcx(source)), 'volledige-bijdragen.ifcx', both);
  const opened = store.getState();
  const written = writeIfcx({ ...buildWriteIFCInput(opened, 'planOnly'), ...opened.ifcxReferences }, clock);
  const reopened = readIfcx(encode(written));
  for (const parsed of [opened, reopened]) {
    assert.equal(parsed.tasks.length, input.tasks.length);
    const first = parsed.tasks.find(task => task.name === a.name);
    const updated = parsed.tasks.filter(task => task.name === name);
    assert.ok(first, 'de eerste taak blijft op het gedeelde pad');
    assert.equal(updated.length, 1);
    assert.notEqual(updated[0].id, first.id);
    assert.equal(parsed.ifcGlobalIds?.[ifcObjectSeed('task', first.id)], firstGuid);
    assert.ok(first.childIds.includes(parsed.tasks.find(task => task.name === child.name)!.id));
  }
  assert.equal(notices(store)[0].detailLines?.filter(line => line.messageKey === 'notifications.ifcRepairedTaskGlobalId').length, 1);
  assert.equal(reopened.ifcPlanningRepairs, undefined);
});

await check('een opgeslagen externe koppeling ververst onder de oude taak-ID vóór en na IFC-merge', async () => {
  const bytes = Uint8Array.from(readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc'));
  const { store } = await openInStore(bytes, 'bron.ifc', both);
  const state = store.getState();
  const sourcePath = '/planningen/bron.ifc';
  const id = 'task-ifc-22icVZXFsEZ1Ius5rjnii6-dup-2';
  const link = { id: 'bestaande-koppeling', direction: 'predecessor', relType: 'FS', lagDays: 0,
    anchorDate: '2000-01-03T08:00', sourceMissing: false, sourceRef: { projectId: state.project.id, taskId: id, filePath: sourcePath } } as const;
  const consumer = writeIFCWithChoices({ ...input, tasks: input.tasks.map((task, i) =>
    i === 0 ? { ...task, externalLinks: [link] } : task) }, clock).content;
  const { store: consumerStore } = await openInStore(encode(consumer), 'afnemer.ifc', both);
  const savedLink = () => consumerStore.getState().tasks.find(task => task.id === input.tasks[0].id)?.externalLinks?.[0];
  assert.equal(savedLink()?.sourceRef.taskId, id);
  const refresh = async (version: Uint8Array) => {
    const source = await readExternalSource(sourcePath, {
      readTextFile: async () => new TextDecoder().decode(version), readFile: async () => version,
    }, {}, { ifcBytes: true });
    consumerStore.setState({ parseExternalSource: async () => source });
    const result = await consumerStore.getState().refreshExternalAnchorsFrom(sourcePath);
    assert.deepEqual(result, { refreshed: 1, missing: 0 });
    const task = source.tasks.find(t => t.id === id)!;
    assert.equal(task.name, 'Wand B bouwen');
    const refreshed = savedLink()!;
    assert.equal(refreshed.anchorDate, sourceAnchorDate(link, task, source));
    assert.notEqual(refreshed.anchorDate, link.anchorDate);
  };
  await refresh(bytes);
  const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!);
  await refresh(saved.bytes);
  assert.deepEqual(stateOf((await openInStore(saved.bytes, sourcePath, both)).store), stateOf(store));
});

await check('een oude crashsnapshot bewijst gedeelde GlobalIds vóór het herstellen van dubbele ouders', async () => {
  const legacy = readIFC(stepWithBoth);
  const meta = { id: 'oude-crashsnapshot', filePath: null, isDirty: true, datesAsRecorded: false };
  const original = recoveryInputFromParsed(legacy, meta);
  const payload = prepareLoadedPayload(payloadFromInput(original), { recompute: false });
  const written = writeRecoverySnapshot(recoverySnapshotInput(recoverySourceDocument(meta.id, payload, true).source, true));
  assert.ok(written.identities);
  assert.deepEqual(written.identities.rows.map(row => row.slice(0, 2)), [[`task:${a.id}`, firstGuid], [`task:${b.id}`, firstGuid]]);
  const writtenRead = readIFC(written.ifc);
  assert.equal(writtenRead.tasks.filter(task => task.childIds.includes(child.id)).length, 2);
  assert.ok(rewritesSnapshot(
    recoveryInputFromParsed(withRecoveryIdentities(writtenRead, written.identities.rows), meta), written.ifc, written.identities.rows,
  ));
  const recovered = await readRecoveryDocument({ ...meta, ifc: written.ifc, mtime: null, snapshotIdentities: written.identities }, new Map(), true);
  assert.equal(recovered.ifcGlobalIds?.[ifcObjectSeed('task', a.id)], firstGuid);
  assert.equal(recovered.ifcGlobalIds?.[ifcObjectSeed('task', b.id)], firstGuid);
  const parents = recovered.tasks.filter(task => task.childIds.includes(child.id)).map(task => task.id);
  assert.deepEqual(parents, [recovered.tasks.find(task => task.id === child.id)?.parentId]);
  assert.equal(parents.length, 1);
});

await check('een gedeeltelijke IFCX-bijdrage met eigen taak-ID volgt die taak na het splitsen van het pad', async () => {
  const updatedName = 'Bijdrage voor de tweede taak';
  for (const [kind, source] of [['vreemd', foreignIfcx]] as const) {
    const shared = source.data.find(entry => entry.attributes[ATTRIBUTE.opsTask]?.id === a.id)!;
    const contribution: IfcxDocument = {
      ...source,
      data: [...source.data, { path: aPath, attributes: {
        [ATTRIBUTE.activity]: { ...shared.attributes[ATTRIBUTE.activity], name: updatedName },
        [ATTRIBUTE.opsTask]: { id: b.id, name: updatedName },
      } }, { path: aPath, attributes: {
        [ATTRIBUTE.activity]: { ...shared.attributes[ATTRIBUTE.activity], description: 'pad zonder taak-ID' },
      } }],
    };
    const { store } = await openInStore(encode(serializeIfcx(contribution)), `bijdrage-${kind}.ifcx`, both);
    const { tasks, ifcGlobalIds } = store.getState();
    const guidOf = (name: string) => tasks.filter(task => task.name === name).map(task => ifcGlobalIds?.[ifcObjectSeed('task', task.id)]);
    assert.equal(tasks.length, input.tasks.length, kind);
    assert.deepEqual(guidOf(b.name), [], kind);
    assert.deepEqual(guidOf(updatedName), [ifcGuid128(`task-globalid-repair:${firstGuid}:2:0`)], kind);
    assert.deepEqual(guidOf(a.name), [firstGuid], kind);
    assert.equal(tasks.find(task => task.name === a.name)?.description, 'pad zonder taak-ID', kind);
    assert.notEqual(tasks.find(task => task.name === updatedName)?.description, 'pad zonder taak-ID', kind);
    assert.equal(notices(store)[0].detailLines?.filter(line => line.messageKey === 'notifications.ifcRepairedTaskGlobalId').length, 1, kind);
  }
});

await check('de melding over een gesplitst IFCX-pad noemt het GlobalId dat de lezer geeft', async () => {
  const textPath = pathOfGlobalId('vendor-taak-a');
  for (const [kind, source] of [['eigen', changedIfcx], ['vreemd', foreignIfcx]] as const) {
    const bytes = encode(serializeIfcx(source).split(aPath).join(textPath));
    const { store } = await openInStore(bytes, `tekstpad-${kind}.ifcx`, both);
    const state = store.getState();
    const first = state.ifcGlobalIds?.[ifcObjectSeed('task', a.id)];
    const second = state.ifcGlobalIds?.[ifcObjectSeed('task', b.id)];
    if (kind === 'eigen') assert.equal(first, 'vendor-taak-a');
    const line = notices(store)[0].detailLines?.find(detail => detail.messageKey === 'notifications.ifcRepairedTaskGlobalId');
    assert.deepEqual(line?.params, { task: b.name, from: first, to: second }, kind);
    assert.notEqual(first, second);
  }
});

await check('zonder flags opent een gedeelde GlobalId ook met een #id boven de grens van de scanner (bevinding 6)', async () => {
  const high = '2147483648';
  const shared = cleanStep.replace(`IFCTASK('${secondGuid}'`, `IFCTASK('${firstGuid}'`)
    .replace(new RegExp(`#${taskStepId(b.id)}(?!\\d)`, 'g'), `#${high}`);
  assert.equal(readIFC(shared).tasks.length, 4);
  const { store } = await openInStore(encode(shared), 'hoog-id.ifc', {});
  assert.deepEqual(store.getState().tasks.map(task => task.name).sort(), input.tasks.map(task => task.name).sort());
  assert.equal(notices(store).length, 1);
  const rows = stateOf(store);
  assert.equal(rows.find(row => row.name === a.name)?.guid, firstGuid);
  assert.notEqual(rows.find(row => row.name === b.name)?.guid, firstGuid);
});

const refusals = (store: Store) => store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.ifcRepairedMergeRefused');
const planningOf = (store: Store) => {
  const state = store.getState();
  const nameOf = (id: string) => state.tasks.find(task => task.id === id)?.name;
  return {
    tasks: stateOf(store),
    sequences: state.sequences.map(s => [nameOf(s.predecessorId), nameOf(s.successorId), s.type, s.lagDays]),
    assignments: state.assignments.map(x => [nameOf(x.taskId), x.resourceId, x.unitsPerDay, x.plannedWorkMinutes, x.costAmount]),
    baselines: state.baselines.map(baseline => [baseline.id, baseline.tasks.map(row => [nameOf(row.taskId), row.start, row.finish])]),
    calendars: [state.calendar, state.calendars],
  };
};

async function downloadsDuring(run: () => Promise<unknown>): Promise<Uint8Array[]> {
  const downloads: Blob[] = [];
  const documentBefore = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const createObjectURL = URL.createObjectURL, revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = blob => { downloads.push(blob as Blob); return 'blob:ifc'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ click() {} }) } });
  try {
    await run();
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    if (documentBefore) Object.defineProperty(globalThis, 'document', documentBefore);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  return Promise.all(downloads.map(async blob => new Uint8Array(await blob.arrayBuffer())));
}

const saveAs = (store: Store) => {
  store.getState().setUI({ foreignChangesQuestion: false });
  return downloadsDuring(() => store.getState().saveFileAs());
};

function assertForeignKept(source: Uint8Array, classes: ArrayLike<number>, saved: Uint8Array) {
  const before = scanForeignStep(source), after = scanForeignStep(saved);
  for (let i = 0; i < before.count; i++) {
    if (classes[i] < 2) continue;
    const j = after.chunkOf(before.id(i));
    assert.notEqual(j, -1, `Bronrecord #${before.id(i)} ontbreekt`);
    assert.deepEqual(saved.subarray(after.start(j), after.end(j)), source.subarray(before.start(i), before.end(i)), `#${before.id(i)}`);
  }
}

async function assertFullSave(store: Store, name: string) {
  const source = store.getState().ifcSource!;
  const [bytes] = await saveAs(store);
  assert.ok(bytes, JSON.stringify(store.getState().ui.notifications.map(n => [n.messageKey, n.params])));
  assert.equal(refusals(store).length, 0);
  assertForeignKept(source.bytes, source.classes, bytes);
  const reopened = await openInStore(bytes, `${name}-opgeslagen.ifc`, both);
  assert.deepEqual(planningOf(reopened.store), planningOf(store));
  return { bytes, reopened: reopened.store };
}

async function assertPlanningApart(store: Store, name: string, records: string) {
  const source = store.getState().ifcSource!;
  const original = source.bytes.slice();
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), source), (error: unknown) => {
    if (!(error instanceof MergeNeedsPhase2Error)) return false;
    console.log(`..  ${name}: planning apart, ${error.cases.map(item => `${item.kind} ${item.detail}`).join('; ').slice(0, 300)}`);
    return true;
  });
  assert.equal((await saveAs(store)).length, 0);
  const refusal = refusals(store).at(-1);
  assert.deepEqual(refusal?.params, { records });
  assert.deepEqual(refusal?.action, { kind: 'savePlanningSeparately', documentId: store.getState().activeDocumentId,
    sourceSha256: source.sha256, labelKey: 'notifications.actions.savePlanningSeparately' });
  const cancelled = await downloadsDuring(() => store.getState().exportAs('ifc', { withoutBuildingModel: true }));
  assert.equal(cancelled.length, 0, 'zonder bevestiging schrijft de app niets');
  setPlanOnlyAsker(async () => true);
  let separate: Uint8Array[];
  try {
    separate = await downloadsDuring(() => store.getState().exportAs('ifc', { withoutBuildingModel: true }));
  } finally { resetPlanOnlyAsker(); }
  assert.equal(separate.length, 1);
  assert.deepEqual(store.getState().ifcSource?.bytes, original);
  const reopened = await openInStore(separate[0], `${name}-planning.ifc`, both);
  assert.equal(reopened.store.getState().ifcSource, null);
  assert.deepEqual(planningOf(reopened.store), planningOf(store));
  assert.equal(notices(reopened.store).length, 0);
  return reopened.store;
}

const bonsai = withBonsaiWorkWeek(readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8'));
const duplicate = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
const atStart = (text: string, ...records: string[]) => text.replace('DATA;\n', `DATA;\n${records.join('\n')}\n`);
const atEnd = (text: string, ...records: string[]) => text.replace(/\nENDSEC;\s*END-ISO-10303-21;/, `\n${records.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
const nest = (id: number, seed: string, parent: number, children: string, text = '$,$') =>
  `#${id}=IFCRELNESTS('${ifcGuid128(seed)}',#168,${text},#${parent},(${children}));`;
const vendor = (id: number, target: string) => `#${id}=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('bronmetadata'),${target});`;
const editTask = (store: Store, name: string) => {
  const state = store.getState();
  const task = state.tasks.find(t => t.name === name);
  assert.ok(task, name);
  state.updateTask(task.id, { description: `Bewerkt na openen: ${name}` });
};
const taskRecords = (text: string, guid: string) => [...text.matchAll(/^#(\d+)=IFCTASK\('([^']*)'/gm)]
  .filter(match => match[2] === guid).map(match => `#${match[1]}`).join(', ');

type Expectation = { full: true } | { full: false; records: string };
type ConflictCase = { name: string; source: string; edit: string; tree?: [string, string][]; edited: Expectation };
const nameTree = (store: Store) => {
  const tasks = store.getState().tasks;
  return Object.fromEntries(tasks.filter(task => task.parentId).map(task => [task.name, tasks.find(p => p.id === task.parentId)!.name]));
};

const CASES: ConflictCase[] = [
  { name: 'gedeelde GlobalId met model', source: duplicate, edit: 'Stucwerk', edited: { full: true } },
  { name: 'gedeelde GlobalId en een tweede DATA-sectie',
    source: duplicate.replace('END-ISO-10303-21;', "DATA('Vendor',('IFC4X3_ADD2'));\n#90000=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('ENDSEC;'),$);\nENDSEC;\nEND-ISO-10303-21;"),
    edit: 'Stucwerk', edited: { full: true } },
  { name: 'gemengd nest met een wand', source: atStart(bonsai, nest(90000, 'gemengd-ouderconflict', 131, '#104,#30')),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Ruwbouw']], edited: { full: true } },
  { name: 'leeg nest', source: atStart(bonsai, nest(90000, 'leeg-nest', 131, '#104')),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Ruwbouw']], edited: { full: false, records: '#106, #90000' } },
  { name: 'leeg nest met bronverwijzing', source: atStart(bonsai, nest(90000, 'leeg-nest-ouderconflict', 131, '#104'), vendor(90001, '#90000')),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Stucwerk']], edited: { full: false, records: '#106, #90000' } },
  { name: 'nest met naam', source: atStart(bonsai, nest(90000, 'leeg-nest-met-tekst', 131, '#104', "'Survey order','Signed off after survey'")),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Stucwerk']], edited: { full: false, records: '#106, #90000' } },
  { name: 'cyclus naast een nest met naam (bevinding 2)',
    source: atEnd(atStart(bonsai, nest(90000, 'benoemd-nest', 131, '#104', "'Survey order',$")),
      nest(90001, 'stucwerk-onder-ruwbouw', 100, '#131'), nest(90002, 'stucwerk-onder-wand', 104, '#131')),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Stucwerk'], ['Stucwerk', 'Ruwbouw']], edited: { full: false, records: '#106, #90000, #90001, #90002' } },
  { name: 'cyclus via bronverwijzing',
    source: atEnd(atStart(bonsai, nest(90000, 'cyclisch-gerefereerd-nest', 131, '#104'), vendor(90001, '#90000')),
      nest(90002, 'stucwerk-onder-wand', 104, '#131')),
    edit: 'Wand B bouwen', tree: [['Wand A bouwen', 'Ruwbouw'], ['Stucwerk', 'Wand A bouwen']], edited: { full: false, records: '#106, #90000' } },
  { name: 'zelfde ouder in twee nesten',
    source: atStart(bonsai, nest(90000, 'vroeg-nest-wand-b', 100, '#108')).replace('(#104,#108));\n', `(#104));\n${nest(90001, 'laat-nest-wand-b', 100, '#108')}\n${vendor(90002, '#90001')}\n`),
    edit: 'Wand A bouwen', tree: [['Wand B bouwen', 'Ruwbouw']], edited: { full: false, records: '#90000, #90001' } },
];

for (const item of CASES) {
  await check(`${item.name}: ongewijzigd opslaan schrijft het origineel, na een bewerking ${item.edited.full ? 'volledig' : 'planning apart'}`, async () => {
    const source = encode(item.source);
    const { store } = await openInStore(source, 'conflict.ifc', both);
    assert.equal(notices(store).length, 1);
    if (item.tree) {
      const tree = nameTree(store);
      for (const [task, parent] of item.tree) assert.equal(tree[task], parent, `${task} onder ${parent}`);
    }
    const again = await openInStore(source, 'conflict.ifc', both);
    assert.deepEqual(planningOf(again.store), planningOf(store));
    const unchanged = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    assert.deepEqual(unchanged.bytes, source, 'ongewijzigd opslaan schrijft het origineel');
    editTask(store, item.edit);
    if (item.edited.full) await assertFullSave(store, item.name);
    else await assertPlanningApart(store, item.name, item.edited.records);
  });
}

await check('twee taken met dezelfde GlobalId: na een andere volgorde en na het wissen van de eerste houdt het model die GlobalId, ook bij een tweede opslag', async () => {
  const shared = '22icVZXFsEZ1Ius5rjnii6';
  const dir = mkdtempSync(join(tmpdir(), 'ops-tweeling-'));
  try {
    const store = await openAt(encode(duplicate), join(dir, 'tweeling.ifc'));
    store.getState().setUI({ foreignChangesQuestion: false });
    const byName = (name: string) => store.getState().tasks.find(task => task.name === name)!;
    const kept = ifcObjectSeed('task', byName('Wand A bouwen').id);
    const survivor = ifcObjectSeed('task', byName('Wand B bouwen').id);
    const repaired = store.getState().ifcGlobalIds?.[survivor];
    assert.notEqual(repaired, shared);
    store.getState().moveTaskTo(byName('Wand B bouwen').id, { parentId: byName('Wand B bouwen').parentId, childIndex: 0 });
    const moved = new TextDecoder().decode(await saveFileAs(store, join(dir, 'tweeling-volgorde.ifc')));
    assert.equal(taskRecords(moved, shared), '#108, #104');
    assert.equal(store.getState().ifcGlobalIds?.[kept], shared);
    assert.equal(store.getState().ifcGlobalIds?.[survivor], repaired);
    assert.deepEqual(planningOf((await openInStore(encode(moved), 'tweeling-volgorde.ifc', both)).store), planningOf(store));
    store.getState().deleteTask(byName('Wand A bouwen').id);
    const first = new TextDecoder().decode(await saveFileAs(store, join(dir, 'tweeling-opgeslagen.ifc')));
    assert.equal(taskRecords(first, shared), '#108');
    assert.match(first, /^#114=IFCRELASSIGNSTOPRODUCT\('0oHvMxggWNftrR39jeFeUQ',#113,\$,\$,\(#144\),\$,#30\);$/m);
    assert.equal(store.getState().ifcGlobalIds?.[survivor], shared);
    assert.deepEqual(planningOf((await openInStore(encode(first), 'tweeling-opgeslagen.ifc', both)).store), planningOf(store));
    editTask(store, 'Stucwerk');
    const second = await saveFileAs(store, join(dir, 'tweeling-opnieuw.ifc'));
    assert.equal(taskRecords(new TextDecoder().decode(second), shared), '#108');
    const reopened = await openInStore(second, 'tweeling-opnieuw.ifc', both);
    assert.deepEqual(planningOf(reopened.store), planningOf(store));
    assert.equal(notices(reopened.store).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('twee taken met dezelfde GlobalId, één in STEP-escape: na het wissen van de eerste houdt de tweede die GlobalId (bevinding 1)', async () => {
  const shared = '22icVZXFsEZ1Ius5rjnii6';
  const spelled = `\\X2\\0032\\X0\\${shared.slice(1)}`;
  const source = encode(duplicate.replace(`#108=IFCTASK('${shared}'`, `#108=IFCTASK('${spelled}'`));
  const dir = mkdtempSync(join(tmpdir(), 'ops-tweeling-escape-'));
  try {
    const store = await openAt(source, join(dir, 'tweeling.ifc'));
    store.getState().setUI({ foreignChangesQuestion: false });
    const byName = (name: string) => store.getState().tasks.find(task => task.name === name)!;
    const survivor = ifcObjectSeed('task', byName('Wand B bouwen').id);
    assert.notEqual(store.getState().ifcGlobalIds?.[survivor], shared);
    store.getState().deleteTask(byName('Wand A bouwen').id);
    const saved = await saveFileAs(store, join(dir, 'tweeling-opgeslagen.ifc'));
    assert.equal(refusals(store).length, 0, JSON.stringify(store.getState().ui.notifications.map(n => [n.messageKey, n.params])));
    const index = scanForeignStep(saved);
    assert.equal(index.globalId(index.chunkOf('108')), spelled);
    assert.equal(store.getState().ifcGlobalIds?.[survivor], shared);
    const reopened = await openInStore(saved, 'tweeling-opgeslagen.ifc', both);
    assert.deepEqual(planningOf(reopened.store), planningOf(store));
    assert.equal(notices(reopened.store).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('na een geslaagde opslag noemt een latere weigering nog de records van het conflict (bevinding 3)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-herstelrecords-'));
  try {
    const store = await openAt(encode(withBonsaiWorkWeek(duplicate)), join(dir, 'tweeling.ifc'));
    store.getState().setUI({ foreignChangesQuestion: false });
    editTask(store, 'Stucwerk');
    const saved = new TextDecoder().decode(await saveFileAs(store, join(dir, 'tweeling-opgeslagen.ifc')));
    assert.equal(taskRecords(saved, '22icVZXFsEZ1Ius5rjnii6'), '#104, #108');
    assert.deepEqual(store.getState().ifcSource?.planningRepairRecords, [104, 108]);
    const state = store.getState();
    state.ensureProjectTaskType({ id: 'type-2257', name: 'Werftype' });
    state.updateTask(state.tasks.find(task => task.name === 'Wand B bouwen')!.id, { taskType: 'USERDEFINED', customTaskTypeId: 'type-2257' });
    await assertPlanningApart(store, 'na geslaagde opslag', '#104, #108');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await check('een nest zonder bewijs en een wijziging van de planning gaan apart; het IFC-bestand blijft bytegelijk', async () => {
  const source = encode(atStart(bonsai, nest(90000, 'leeg-nest', 131, '#104')));
  const { store } = await openInStore(source, 'apart.ifc', both);
  editTask(store, 'Wand B bouwen');
  await assertPlanningApart(store, 'apart', '#106, #90000');
  assert.deepEqual(store.getState().ifcSource?.bytes, source);
  assert.equal(store.getState().isDirty, true);
});
function duplicateGuidMetadata(kind: 'taaktypes' | 'basislijn' | 'oude basislijn'): Uint8Array {
  const tasks = structuredClone(input.tasks);
  const [first, second] = tasks;
  const type = { id: '2257-werftype', name: 'Werftype', color: '#004466' };
  const baseline = {
    id: '2257-basislijn', name: 'Vastlegging', createdAt: '2026-11-02T00:00:00Z',
    projectEnd: '2026-11-13T00:00:00', projectDuration: 10,
    tasks: (kind === 'oude basislijn' ? [second] : [first, second]).map((task, index) => ({
      taskId: task.id, start: `2026-11-0${index + 2}T00:00:00`, finish: `2026-11-0${index + 3}T00:00:00`,
      duration: index + 1, isMilestone: false,
    })),
  };
  if (kind === 'taaktypes') for (const task of [first, second]) {
    task.taskType = 'USERDEFINED';
    task.customTaskTypeId = type.id;
  }
  const { content } = writeIFCWithChoices({
    ...input, tasks, customTaskTypes: kind === 'taaktypes' ? [type] : [],
    baselines: kind === 'taaktypes' ? [] : [baseline], activeBaselineId: kind === 'taaktypes' ? null : baseline.id,
  }, clock);
  const foreign = "#90002=IFCPROPERTYSINGLEVALUE('VendorTag',$,IFCLABEL('bronmetadata'),$);";
  if (kind === 'oude basislijn') {
    const legacy = ifcGuid(second.id);
    const prop = content.match(/^#(\d+)=IFCPROPERTYSINGLEVALUE\('TaskGuids',.*;$/m)!;
    return encode(content.replace(prop[0], '').replace(/^#\d+=IFCPROPERTYSET\([^\n]*'OPS_Baselines'[^\n]*$/m,
      (line) => line.replace(`,#${prop[1]}`, '')).split(firstGuid).join(legacy).split(secondGuid).join(legacy)
      .replace('DATA;\n', `DATA;\n${foreign}\n`));
  }
  return encode(content.split(secondGuid).join(firstGuid).replace('DATA;\n', `DATA;\n${foreign}\n`));
}
function wallTaskTypes(owners: string): string {
  const oldGuid = '22icVZXFsEZ1Ius5rjnii6';
  const repairedGuid = ifcGuid128(`task-globalid-repair:${oldGuid}:2:0`);
  return [
    `#90050=IFCPROPERTYSINGLEVALUE('TaskTypes',$,IFCTEXT('{"definitions":[{"id":"vendor-old","name":"Vendor"}],"taskTypeIds":{"${oldGuid}":"vendor-old","${repairedGuid}":"vendor-new"}}'),$);`,
    "#90051=IFCPROPERTYSET('2Wq9Ov6Hn5fw6bM0bgDK2X',$,'OPS_TaskTypes',$,(#90050));",
    `#90052=IFCRELDEFINESBYPROPERTIES('2Wq9Ov6Hn5fw6bM0bgDK2Y',$,$,$,(${owners}),#90051);`,
  ].join('\n');
}

for (const kind of ['taaktypes', 'basislijn', 'oude basislijn'] as const) {
  await check(`GlobalId-metadata van ${kind} wijst na openen en na opslaan naar dezelfde taak (bevinding 3)`, async () => {
    const source = duplicateGuidMetadata(kind);
    const { store } = await openInStore(source, 'gedeelde-id-met-metadata.ifc', both);
    const metadataOf = (opened: Store) => {
      const state = opened.getState();
      const ids = [a, b].map(original => state.tasks.find(task => task.name === original.name)!.id);
      return kind === 'taaktypes'
        ? ids.map(id => state.tasks.find(task => task.id === id)?.customTaskTypeId)
        : state.baselines.find(baseline => baseline.id === '2257-basislijn')?.tasks.map(row => [ids.indexOf(row.taskId), row.duration]);
    };
    const expected = kind === 'taaktypes' ? ['2257-werftype', '2257-werftype'] : kind === 'basislijn' ? [[0, 1], [1, 2]] : [[1, 1]];
    assert.deepEqual(metadataOf(store), expected);
    const unchanged = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    assert.deepEqual(unchanged.bytes, source);
    store.getState().updateTask(store.getState().tasks.find(task => task.name === other.name)!.id, { name: 'Andere taak gewijzigd' });
    const saved = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!).then(() => true, error => {
      assert.ok(error instanceof MergeNeedsPhase2Error, String(error));
      return false;
    });
    const records = taskRecords(new TextDecoder().decode(source), kind === 'oude basislijn' ? ifcGuid(b.id) : firstGuid);
    const reopened = saved ? (await assertFullSave(store, kind)).reopened : await assertPlanningApart(store, kind, records);
    assert.deepEqual(metadataOf(reopened), expected);
    console.log(`..  ${kind}: ${saved ? 'volledig opgeslagen' : 'planning apart'}`);
  });
}

for (const escaped of [false, true]) {
  await check(`een herstelde taak krijgt geen GlobalId die al bij een wand hoort, ook bij heropenen in de merge${escaped ? ' (STEP-escape)' : ''}`, async () => {
    const taskGuid = '22icVZXFsEZ1Ius5rjnii6';
    const wallGuid = ifcGuid128(`task-globalid-repair:${taskGuid}:2:0`);
    const spelled = escaped
      ? `\\X2\\${wallGuid.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\${wallGuid.slice(1)}` : wallGuid;
    const source = encode(duplicate.replace("#30=IFCWALL('1aALy$zGOcIqnTsDxwVNtC'", `#30=IFCWALL('${spelled}'`));
    const { store } = await openInStore(source, 'dubbele-taak-met-wand.ifc', both);
    const repaired = store.getState().tasks.find(task => task.name === 'Wand B bouwen')!;
    assert.equal(store.getState().ifcGlobalIds?.[ifcObjectSeed('task', repaired.id)], ifcGuid128(`task-globalid-repair:${taskGuid}:2:1`));
    const unchanged = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    assert.deepEqual(unchanged.bytes, source);
    editTask(store, 'Stucwerk');
    const { bytes } = await assertFullSave(store, 'wand');
    const index = scanForeignStep(bytes);
    assert.equal(index.globalId(index.chunkOf('30')), spelled);
    const owners: string[] = [];
    for (let i = 0; i < index.count; i++) if (index.isEntity(i) && index.decodedGlobalId(i) === wallGuid) owners.push(index.id(i));
    assert.deepEqual(owners, ['30']);
  });
}

for (const [owners, label] of [['#30', 'alleen een wand'], ['#104,#30', 'ook een taak']] as const) {
  await check(`taaktypemetadata van ${label} bij een gedeelde GlobalId`, async () => {
    const source = encode(atStart(duplicate, wallTaskTypes(owners)));
    const { store } = await openInStore(source, 'wand-taaktypen.ifc', both);
    const unchanged = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    assert.deepEqual(unchanged.bytes, source);
    editTask(store, 'Stucwerk');
    const { bytes } = await assertFullSave(store, label);
    const pset = wallTaskTypes(owners).split('\n');
    assert.deepEqual(pset.map(line => new TextDecoder().decode(bytes).split('\n').filter(out => out === line).length), [1, 1, 1]);
  });
}

const cyclicIfcxFixture = (own: boolean, bothChoicesCyclic: boolean) => {
  const tasks = structuredClone([a, b, child, other]);
  const [first, second, third, root] = tasks;
  first.parentId = root.id;
  first.childIds = [second.id, third.id];
  second.parentId = first.id;
  second.childIds = [];
  third.parentId = first.id;
  third.childIds = [];
  root.parentId = null;
  root.childIds = [first.id];
  const inputPlanning = { ...input, tasks, sequences: [] };
  const canonical: IfcxDocument = JSON.parse(writeIfcx(inputPlanning, clock));
  const preferred = own ? ATTRIBUTE.opsTask : ATTRIBUTE.activity;
  const alternate = own ? ATTRIBUTE.activity : ATTRIBUTE.opsTask;
  const document = {
    ...canonical, header: own ? canonical.header : foreignIfcx.header,
    data: canonical.data.map(entry => entry.attributes[ATTRIBUTE.opsTask]?.id !== first.id ? entry : {
      ...entry, attributes: {
        ...entry.attributes,
        [preferred]: { ...entry.attributes[preferred], parent: bPath },
        ...(bothChoicesCyclic ? { [alternate]: { ...entry.attributes[alternate], parent: childEntry.path } } : {}),
      },
    }),
  };
  return { bytes: encode(serializeIfcx(document)), inputPlanning, first, second, root };
};

for (const own of [true, false]) {
  await check(`IFCX kiest de ouder zonder cyclus (${own ? 'eigen' : 'vreemd'})`, async () => {
    const { bytes, first, second, root } = cyclicIfcxFixture(own, false);
    const result = own ? readIfcx(bytes) : readForeignIfcxPlanning(bytes).planning;
    assert.equal(result.tasks.find(task => task.id === first.id)?.parentId, root.id);
    assert.equal(result.tasks.find(task => task.id === second.id)?.parentId, first.id);
    assert.deepEqual(result.ifcPlanningRepairs, [{ kind: 'parent', task: first.name, parent: root.name }]);
    const reopened = readIfcx(encode(writeIfcx(result, clock)));
    assert.equal(reopened.tasks.find(task => task.id === first.id)?.parentId, root.id);
    assert.equal(reopened.ifcPlanningRepairs, undefined);
  });
  await check(`IFCX weigert twee cyclische ouderkeuzes (${own ? 'eigen' : 'vreemd'})`, async () => {
    const { bytes } = cyclicIfcxFixture(own, true);
    assert.throws(() => own ? readIfcx(bytes) : readForeignIfcxPlanning(bytes), /cyclus/i);
  });
}

await check('de IFCX-schrijver weigert een cyclische taakboom', async () => {
  const { inputPlanning, first, second, root } = cyclicIfcxFixture(true, false);
  first.parentId = second.id;
  second.childIds.push(first.id);
  root.childIds = [];
  assert.throws(() => writeIfcx(inputPlanning, clock), /cyclus/i);
});

await check('IFCX bewaart de kindervolgorde als ouderkeuzes twee groepen veranderen', async () => {
  const tasks = structuredClone([a, b, child, other]);
  const [first, second, sibling, root] = tasks;
  first.parentId = root.id;
  first.childIds = [second.id];
  second.parentId = first.id;
  second.childIds = [];
  sibling.parentId = root.id;
  sibling.childIds = [];
  root.parentId = null;
  root.childIds = [sibling.id, first.id];
  const canonical: IfcxDocument = JSON.parse(writeIfcx({ ...input, tasks, sequences: [] }, clock));
  assert.ok(canonical.data.some(entry => entry.attributes[ATTRIBUTE.opsTask]?.place !== undefined));
  const data = canonical.data.map(entry => {
    const ops = entry.attributes[ATTRIBUTE.opsTask];
    return ops?.id === first.id || ops?.id === sibling.id
      ? { ...entry, attributes: { ...entry.attributes, [ATTRIBUTE.opsTask]: { ...ops, parent: bPath } } }
      : entry;
  });
  const read = readIfcx(encode(serializeIfcx({ ...canonical, data })));
  assert.deepEqual(read.tasks.find(task => task.id === root.id)?.childIds, [first.id]);
  assert.deepEqual(read.tasks.find(task => task.id === second.id)?.childIds, [sibling.id]);
  const reopened = readIfcx(encode(writeIfcx(read, clock)));
  assert.deepEqual(reopened.tasks.map(task => [task.id, task.parentId, task.childIds]),
    read.tasks.map(task => [task.id, task.parentId, task.childIds]));
  assert.equal(reopened.ifcPlanningRepairs, undefined);
});

await check('de gewone STEP-lezer kiest een eerdere ouder als de laatste keuze een cyclus vormt', async () => {
  const first = `#90000=IFCRELNESTS('${ifcGuid128('veilige-step-ouder')}',$,$,$,#${taskStepId(other.id)},(#${taskStepId(a.id)}));`;
  const last = `#90001=IFCRELNESTS('${ifcGuid128('cyclische-step-ouder')}',$,$,$,#${taskStepId(child.id)},(#${taskStepId(a.id)}));`;
  const content = cleanStep.replace(/\nENDSEC;\s*END-ISO-10303-21;/, `\n${first}\n${last}\nENDSEC;\nEND-ISO-10303-21;`);
  const result = readIFC(content, {}, { repairPlanning: true });
  const checkTree = ({ tasks }: Pick<typeof result, 'tasks'>) => {
    assert.equal(tasks.find(task => task.id === a.id)?.parentId, other.id);
    assert.equal(tasks.find(task => task.id === child.id)?.parentId, a.id);
    assert.deepEqual(tasks.find(task => task.id === other.id)?.childIds, [a.id]);
    assert.deepEqual(tasks.find(task => task.id === a.id)?.childIds, [child.id]);
    assert.deepEqual(tasks.find(task => task.id === child.id)?.childIds, []);
  };
  checkTree(result);
  const foreign = "#90002=IFCPROPERTYSINGLEVALUE('VendorTag',$,IFCLABEL('bronmetadata'),$);";
  for (const step of [content, content.replace('DATA;\n', `DATA;\n${foreign}\n`)]) {
    const { store } = await openInStore(encode(step), 'step-oudercyclus.ifc', both);
    const state = store.getState();
    checkTree(state);
    const source = state.ifcSource;
    assert.equal(source?.foreign, step === content ? undefined : true);
    const saved = source ? (await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), source)).bytes : (await saveAs(store))[0];
    const reopened = await openInStore(saved, 'step-oudercyclus-heropend.ifc', both);
    checkTree(reopened.store.getState());
    if (source) {
      assert.deepEqual(saved, encode(step));
      assert.deepEqual(notices(reopened.store)[0]?.detailLines, notices(store)[0]?.detailLines);
    } else assert.equal(notices(reopened.store).length, 0);
  }
  assert.throws(() => readIFC(content.replace(first, ''), {}, { repairPlanning: true }), /cyclus/i);
});

checkVoltooid();
process.exitCode = failures ? 1 : 0;
