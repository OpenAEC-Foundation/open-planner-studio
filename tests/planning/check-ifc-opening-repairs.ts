import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
import { checkMergeOutput, MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { isStepControl } from '@/services/ifc/stepLexical';
import { buildWriteIFCInput } from '@/services/documentData';
import { candidateFromIfcText } from '@/state/dependentCandidates';
import { readExternalSource } from '@/state/externalSource';
import { payloadFromInput, recoveryInputFromParsed } from '@/state/documentContract';
import { prepareLoadedPayload } from '@/state/documentActivation';
import { readRecoveryDocument, rewritesSnapshot } from '@/state/readRecoveryDocument';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

installDeterminism();
const encode = (text: string) => new TextEncoder().encode(text);
const clock = new Date('2026-11-30T12:00:00Z');
const both = { ifcForeignContent: true, ifcx: true };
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

await check('een onbeschadigd STEP-bestand vraagt geen inventaris voor reparatie op', async () => {
  const parsed = readIFC(cleanStep, {}, {
    repairPlanning: true,
    foreignSourceBytes: encode(cleanStep),
    reserveSourceGlobalIds: () => assert.fail('GlobalIds inventariseren zonder dubbele identiteit'),
    chooseIfcNests: () => assert.fail('IFC-nesten inventariseren zonder dubbele ouder'),
  });
  assert.equal(parsed.ifcPlanningRepairs, undefined);
  assert.equal(parsed.ifcStepRepairs, undefined);
  for (const task of input.tasks) {
    assert.ok(parsed.tasks.some(read => read.id === task.id));
    const seed = ifcObjectSeed('task', task.id);
    assert.equal(parsed.ifcGlobalIds?.[seed], input.ifcGlobalIds?.[seed]);
  }
});

for (const [name, bytes, flags] of [
  ['hersteld-off.ifc', encode(stepWithBoth), { ifcx: true }],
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

for (const [file, changed] of [['bonsai-4d.ifc', false], ['dubbele-globalids.ifc', true]] as const) {
  await check(`${file}: IFC-merge bewaart vreemde records en laat de taakidentiteiten overeenkomen met IFCX`, async () => {
    const bytes = Uint8Array.from(readFileSync(`tests/fixtures/ifc-foreign/${file}`));
    const { store } = await openInStore(bytes, file, both);
    const state = store.getState();
    if (changed) assert.equal(state.isDirty, true);
    assert.equal(notices(store).length, changed ? 1 : 0);
    const prepared = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!);
    if (!changed) assert.deepEqual(prepared.bytes, bytes);
    const before = scanForeignStep(bytes), after = scanForeignStep(prepared.bytes);
    for (let i = 0; i < before.count; i++) {
      if (state.ifcSource!.classes[i] < 2) continue;
      const j = after.chunkOf(before.id(i));
      assert.notEqual(j, -1, `Bronrecord #${before.id(i)} ontbreekt`);
      assert.deepEqual(prepared.bytes.subarray(after.start(j), after.end(j)), bytes.subarray(before.start(i), before.end(i)));
    }
    const sameTasks = (otherStore: Store) => assert.deepEqual(stateOf(otherStore), stateOf(store));
    sameTasks((await openInStore(prepared.bytes, 'opgeslagen.ifc', both)).store);
    if (changed) {
      const ifcx = writeIfcx(buildWriteIFCInput(state, 'planOnly'), clock);
      sameTasks((await openInStore(encode(ifcx), 'opgeslagen.ifcx', both)).store);
    }
  });
}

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

await check('IFC-merge houdt het vreemde lid in een nest waaruit de taak verdween', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const relation = `#90000=IFCRELNESTS('${ifcGuid128('gemengd-ouderconflict')}',#168,$,$,#131,(#104,#30));`;
  const bytes = encode(original.replace('DATA;\n', `DATA;\n${relation}\n`));
  const { store } = await openInStore(bytes, 'dubbele-ouder-met-model.ifc', both);
  const state = store.getState();
  assert.equal(notices(store).length, 1);
  assert.deepEqual(notices(store)[0].detailLines?.[0]?.params, { task: 'Wand A bouwen', parent: 'Ruwbouw' });
  const prepared = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!);
  const out = new TextDecoder().decode(prepared.bytes);
  assert.ok(out.includes(relation.replace('(#104,#30)', '(#30)')));
  const index = scanForeignStep(prepared.bytes);
  const child = index.chunkOf('104');
  const parents: string[] = [];
  for (let i = 0; i < index.count; i++) {
    if (index.type(i) === 'IFCRELNESTS' && index.refsAt(i, 5).includes(child)) parents.push(index.id(index.refAt(i, 4)));
  }
  assert.deepEqual(parents, ['100']);
  const back = await openInStore(prepared.bytes, 'bewaarde-ouder.ifc', both);
  assert.deepEqual(stateOf(back.store), stateOf(store));
  assert.equal(notices(back.store).length, 0);
});

await check('IFC-merge laat commentaar en witruimte vóór een weggehaald nest bytegelijk staan', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const prefix = 'DATA;\n \t/* Vendor: maatreferentie voor de volgende relatie. */\r\n\t';
  const relation = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-voorafgegaan-door-commentaar')}',#168,$,$,#131,(#104));`;
  const { store } = await openInStore(encode(original.replace('DATA;\n', `${prefix}${relation}\n`)), 'nest-met-commentaar.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource && state.ifcSource.stepRepairs?.nestMembers?.has('90000'));
  const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  assert.equal(scanForeignStep(saved.bytes).chunkOf('90000'), -1);
  assert.deepEqual(saved.bytes, encode(original.replace('DATA;\n', `${prefix}\n`)));
});

await check('een bronverwijzing houdt het anders lege nest in stand en de IFC schrijft beide bronrecords bytegelijk', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const relation = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-ouderconflict')}',#168,$,$,#131,(#104));`;
  const foreign = "#90001=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('bronmetadata'),#90000);";
  const damaged = original.replace('DATA;\n', `DATA;\n${relation}\n${foreign}\n`);
  const { store } = await openInStore(encode(damaged), 'leeg-nest-met-bronverwijzing.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource);
  assert.equal(notices(store).length, 1);
  assert.deepEqual(notices(store)[0].detailLines?.map(line => line.params), [{ task: 'Wand A bouwen', parent: 'Stucwerk' }]);
  const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const output = new TextDecoder().decode(saved.bytes);
  assert.ok(output.includes(relation) && output.includes(foreign));
  const index = scanForeignStep(saved.bytes);
  const child = index.chunkOf('104');
  const nests: string[] = [];
  for (let i = 0; i < index.count; i++) {
    if (index.type(i) === 'IFCRELNESTS' && index.refsAt(i, 5).includes(child)) nests.push(index.id(i));
  }
  assert.deepEqual(nests, ['90000']);
  const back = await openInStore(saved.bytes, 'bewaarde-bronverwijzing.ifc', both);
  assert.deepEqual(stateOf(back.store), stateOf(store));
  assert.equal(notices(back.store).length, 0);
});

await check('als elk kandidaatnest leeg zou worden met een bronverwijzing noemt de melding de te herstellen records', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const relation = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-ouderconflict')}',#168,$,$,#131,(#104));`;
  const foreign = "#90001=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('bronmetadata'),#90000);";
  const correctedRecord = foreign.replace('#90000', '$');
  const secondRef = "#90002=IFCPROPERTYSINGLEVALUE('VendorRecord2',$,IFCLABEL('bronmetadata'),#106);";
  const damaged = original.replace('(#104,#108)', '(#104)').replace('DATA;\n', `DATA;\n${relation}\n${foreign}\n${secondRef}\n`);
  const opened = await openInStore(encode(damaged), 'leeg-nest-met-bronverwijzing.ifc', both);
  const state = opened.store.getState();
  assert.ok(state.ifcSource);
  assert.equal(notices(opened.store).length, 1);
  assert.ok(notices(opened.store)[0].detailLines?.some(line =>
    line.messageKey === 'notifications.ifcRepairedNestSourceAction'
    && line.params?.nest === '#90000' && line.params.records === '#90001'));
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => item.kind === 'bronherstel' && item.sourceId === 90000));
  assert.deepEqual(state.ifcSource.bytes, encode(damaged));

  const corrected = await openInStore(encode(damaged.replace(foreign, correctedRecord)), 'bronverbeterd.ifc', both);
  const fixed = corrected.store.getState();
  assert.ok(fixed.ifcSource);
  assert.ok(notices(corrected.store)[0].detailLines?.every(line => line.params?.nest === undefined));
  const saved = await prepareIfcWrite(buildWriteIFCInput(fixed, 'merge'), fixed.ifcSource);
  const index = scanForeignStep(saved.bytes);
  assert.equal(index.chunkOf('90000'), -1);
  const output = new TextDecoder().decode(saved.bytes);
  assert.ok(output.includes(correctedRecord) && output.includes(secondRef));
});

async function saveAsDownloads(store: Store): Promise<Blob[]> {
  store.getState().setUI({ foreignChangesQuestion: false });
  const downloads: Blob[] = [];
  const documentBefore = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const createObjectURL = URL.createObjectURL, revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = blob => { downloads.push(blob as Blob); return 'blob:ifc'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ click() {} }),
  } });
  try {
    await store.getState().saveFileAs();
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    if (documentBefore) Object.defineProperty(globalThis, 'document', documentBefore);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  return downloads;
}

await check('een nest met naam of beschrijving houdt het kind en Opslaan als bewaart die tekst', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const named = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-met-tekst')}',#168,'Survey order','Signed off after survey',#131,(#104));`;
  const damaged = encode(original.replace('DATA;\n', `DATA;\n${named}\n`));
  const { store } = await openInStore(damaged, 'nest-met-tekst.ifc', both);
  assert.equal(notices(store).length, 1);
  assert.deepEqual(notices(store)[0].detailLines?.map(line => [line.messageKey, line.params]),
    [['notifications.ifcRepairedTaskParent', { task: 'Wand A bouwen', parent: 'Stucwerk' }]]);
  const downloads = await saveAsDownloads(store);
  assert.equal(downloads.length, 1, JSON.stringify(store.getState().ui.notifications));
  const saved = new Uint8Array(await downloads[0].arrayBuffer());
  const text = new TextDecoder().decode(saved);
  assert.ok(text.includes(named), 'de kopie verloor de naam of beschrijving van #90000');
  assert.ok(text.includes("#106=IFCRELNESTS('0fOgw0pfPVgWjqU$onaVq$',#168,$,$,#100,(#108));"));
  const reopened = await openInStore(saved, 'nest-met-tekst-kopie.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
  assert.equal(notices(reopened.store).length, 0);

  const plain = encode(original.replace('DATA;\n', `DATA;\n${named.replace("'Survey order','Signed off after survey'", '$,$')}\n`));
  const control = await openInStore(plain, 'nest-zonder-tekst.ifc', both);
  assert.deepEqual(notices(control.store)[0].detailLines?.map(line => line.params), [{ task: 'Wand A bouwen', parent: 'Ruwbouw' }]);
  const copies = await saveAsDownloads(control.store);
  assert.equal(copies.length, 1, JSON.stringify(control.store.getState().ui.notifications));
  const copy = new Uint8Array(await copies[0].arrayBuffer());
  assert.equal(scanForeignStep(copy).chunkOf('90000'), -1);
  const back = await openInStore(copy, 'nest-zonder-tekst-kopie.ifc', both);
  assert.deepEqual(stateOf(back.store), stateOf(control.store));
  assert.equal(notices(back.store).length, 0);
});

async function assertNestTextRefusal(store: Store, damaged: Uint8Array, nest: string) {
  assert.ok(notices(store)[0].detailLines?.some(line =>
    line.messageKey === 'notifications.ifcRepairedNestText' && line.params?.nest === `#${nest}`));
  const state = store.getState();
  assert.ok(state.ifcSource);
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => item.kind === 'bronherstel' && item.sourceId === Number(nest)));
  assert.equal((await saveAsDownloads(store)).length, 0);
  assert.deepEqual(store.getState().ifcSource?.bytes, damaged);
  const reopened = await openInStore(damaged, 'nest-met-tekst-opnieuw.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
  assert.deepEqual(notices(reopened.store)[0]?.detailLines, notices(store)[0].detailLines);
}

await check('als twee nesten met tekst leeg zouden worden houdt één het kind en weigert Opslaan als voor het andere', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const named = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-met-tekst')}',#168,'Survey order','Signed off after survey',#131,(#104));`;
  const second = `#90003=IFCRELNESTS('${ifcGuid128('tweede-nest-met-tekst')}',#168,$,'Wall order',#108,(#104));`;
  const damaged = encode(original.replace('DATA;\n', `DATA;\n${named}\n${second}\n`));
  const { store } = await openInStore(damaged, 'twee-nesten-met-tekst.ifc', both);
  assert.equal(store.getState().tasks.find(task => task.name === 'Wand A bouwen')!.parentId,
    store.getState().tasks.find(task => task.name === 'Stucwerk')!.id);
  assert.ok(notices(store)[0].detailLines?.every(line => line.params?.nest !== '#90000'));
  await assertNestTextRefusal(store, damaged, '90003');
});

await check('een nest met tekst wijkt voor de cyclusregel en dan weigert Opslaan als', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const named = `#90000=IFCRELNESTS('${ifcGuid128('cyclisch-nest-met-tekst')}',#168,'Survey order',$,#131,(#104));`;
  const nested = `#90002=IFCRELNESTS('${ifcGuid128('stucwerk-onder-wand-met-tekst')}',#168,$,$,#104,(#131));`;
  const damaged = encode(original.replace('DATA;\n', `DATA;\n${named}\n`).replace(/\nENDSEC;\s*END-ISO-10303-21;/,
    `\n${nested}\nENDSEC;\nEND-ISO-10303-21;`));
  const { store } = await openInStore(damaged, 'nest-met-tekst-cyclisch.ifc', both);
  const tasks = store.getState().tasks;
  const wall = tasks.find(task => task.name === 'Wand A bouwen')!;
  assert.equal(wall.parentId, tasks.find(task => task.name === 'Ruwbouw')!.id);
  assert.equal(tasks.find(task => task.name === 'Stucwerk')!.parentId, wall.id);
  await assertNestTextRefusal(store, damaged, '90000');
});

for (const escaped of [false, true]) await check(`een herstelde taak krijgt geen GlobalId dat al bij een bewaarde wand hoort${escaped ? ' (STEP-escape)' : ''}`, async () => {
  const source = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const taskGuid = '22icVZXFsEZ1Ius5rjnii6';
  const wallGuid = ifcGuid128(`task-globalid-repair:${taskGuid}:2:0`);
  const spelled = escaped
    ? `\\X2\\${wallGuid.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\${wallGuid.slice(1)}` : wallGuid;
  const bytes = encode(source.replace("#30=IFCWALL('1aALy$zGOcIqnTsDxwVNtC'", `#30=IFCWALL('${spelled}'`));
  const { store } = await openInStore(bytes, 'dubbele-taak-met-bewaarconflict.ifc', both);
  const state = store.getState();
  const repaired = state.tasks.find(task => task.name === 'Wand B bouwen')!;
  assert.equal(state.ifcGlobalIds?.[ifcObjectSeed('task', repaired.id)], ifcGuid128(`task-globalid-repair:${taskGuid}:2:1`));
  const prepared = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!);
  const index = scanForeignStep(prepared.bytes);
  assert.equal(index.globalId(index.chunkOf('30')), spelled);
  assert.equal(index.decodedGlobalId(index.chunkOf('30')), wallGuid);
  const decoded = new Map<string, string[]>();
  for (let i = 0; i < index.count; i++) {
    const guid = index.isEntity(i) ? index.decodedGlobalId(i) : '';
    if (guid) decoded.set(guid, [...decoded.get(guid) ?? [], index.id(i)]);
  }
  assert.deepEqual(decoded.get(wallGuid), ['30']);
});

await check('Opslaan als behoudt de bytes tussen leden van een ingekort IFC-nest', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const kept = '\r\n\t/* Vendor: meetpunt voor wand #30, maat 25 µm. */  #30 ';
  const relation = `#90000=IFCRELNESTS('${ifcGuid128('gemengd-ouderconflict-met-commentaar')}',#168,$,$,#131,( #104,${kept}));`;
  const { store } = await openInStore(encode(original.replace('DATA;\n', `DATA;\n${relation}\n`)), 'nest-met-commentaar.ifc', both);
  const downloads = await saveAsDownloads(store);
  assert.equal(downloads.length, 1, JSON.stringify(store.getState().ui.notifications));
  const bytes = new Uint8Array(await downloads[0].arrayBuffer());
  const expected = relation.replace('#104,', '');
  const index = scanForeignStep(bytes);
  const nest = index.chunkOf('90000');
  assert.deepEqual(bytes.slice(index.entityStart(nest), index.end(nest)), encode(expected));
  const reopened = await openInStore(bytes, 'kopie-met-commentaar.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
  assert.equal(notices(reopened.store).length, 0);
});

await check('een bronverwijzing mag bij ouderherstel geen cyclus veroorzaken', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const losing = `#90000=IFCRELNESTS('${ifcGuid128('cyclisch-gerefereerd-nest')}',#168,$,$,#131,(#104));`;
  const vendor = "#90001=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('bronmetadata'),#90000);";
  const nested = `#90002=IFCRELNESTS('${ifcGuid128('stucwerk-onder-wand')}',#168,$,$,#104,(#131));`;
  const damaged = original.replace('DATA;\n', `DATA;\n${losing}\n${vendor}\n`).replace(/\nENDSEC;\s*END-ISO-10303-21;/,
    `\n${nested}\nENDSEC;\nEND-ISO-10303-21;`);
  const { store } = await openInStore(encode(damaged), 'nest-zou-cyclisch-worden.ifc', both);
  const state = store.getState();
  const wall = state.tasks.find(task => task.name === 'Wand A bouwen')!;
  const plaster = state.tasks.find(task => task.name === 'Stucwerk')!;
  const parent = state.tasks.find(task => task.name === 'Ruwbouw')!;
  assert.equal(wall.parentId, parent.id);
  assert.equal(plaster.parentId, wall.id);
  assert.ok(notices(store)[0].detailLines?.some(line =>
    line.messageKey === 'notifications.ifcRepairedNestSourceAction'
    && line.params?.nest === '#90000' && line.params.records === '#90001'));
  assert.ok(state.ifcSource);
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => item.kind === 'bronherstel' && item.sourceId === 90000));
  assert.deepEqual(state.ifcSource.bytes, encode(damaged));
});

await check('de kinderen staan in de volgorde van de IFC-nesten die overblijven', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const early = `#90000=IFCRELNESTS('${ifcGuid128('vroeg-nest-wand-b')}',#168,$,$,#100,(#108));`;
  const late = `#90001=IFCRELNESTS('${ifcGuid128('laat-nest-wand-b')}',#168,$,$,#100,(#108));`;
  const vendor = "#90002=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('bronmetadata'),#90001);";
  const damaged = original.replace('DATA;\n', `DATA;\n${early}\n`)
    .replace('(#104,#108));\n', `(#104));\n${late}\n${vendor}\n`);
  const { store } = await openInStore(encode(damaged), 'zelfde-ouder-ander-nest.ifc', both);
  const state = store.getState();
  const parent = state.tasks.find(task => task.name === 'Ruwbouw')!;
  assert.deepEqual(parent.childIds.map(id => state.tasks.find(task => task.id === id)?.name), ['Wand A bouwen', 'Wand B bouwen']);
  assert.ok(state.ifcSource);
  const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const output = new TextDecoder().decode(saved.bytes);
  assert.ok(output.includes(late) && output.includes(vendor));
  assert.equal(scanForeignStep(saved.bytes).chunkOf('90000'), -1);
  const reopened = await openInStore(saved.bytes, 'bewaarde-volgorde.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
  assert.equal(notices(reopened.store).length, 0);
});

await check('IFC-taakidentiteitsherstel wordt in de eerste DATA-sectie opgeslagen', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const extra = "DATA('Vendor',('IFC4X3_ADD2'));\n#90000=IFCPROPERTYSINGLEVALUE('VendorRecord',$,IFCLABEL('ENDSEC;'),$);\nENDSEC;\n";
  const damaged = original.replace('END-ISO-10303-21;', `${extra}END-ISO-10303-21;`);
  const { store } = await openInStore(encode(damaged), 'gedeelde-id-met-twee-secties.ifc', both);
  const state = store.getState();
  const wall = state.tasks.find(task => task.name === 'Wand B bouwen')!;
  assert.equal(wall.id, 'task-ifc-22icVZXFsEZ1Ius5rjnii6-dup-2');
  assert.ok(state.ifcSource);
  assert.ok(state.ifcSource.stepRepairs?.internalTaskIds?.has('108'));
  const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const output = new TextDecoder().decode(saved.bytes);
  const firstSection = output.slice(output.indexOf('DATA;'), output.indexOf(extra));
  assert.ok(firstSection.includes("'OPS_TaskIdentity'"));
  assert.ok(output.includes(extra), 'de tweede DATA-sectie blijft bytegelijk');
  const reopened = await openInStore(saved.bytes, 'bewaarde-secties.ifc', both);
  assert.equal(reopened.store.getState().tasks.find(task => task.name === wall.name)?.id, wall.id);
  assert.equal(notices(reopened.store).length, 0);
});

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
    assert.ok(state.ifcSource);
    const saved = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
    const reopened = await openInStore(saved.bytes, 'step-oudercyclus-heropend.ifc', both);
    checkTree(reopened.store.getState());
    assert.equal(notices(reopened.store).length, 0);
  }
  assert.throws(() => readIFC(content.replace(first, ''), {}, { repairPlanning: true }), /cyclus/i);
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

await check('een oude basislijn zonder TaskGuids bewaart het impliciete doel bij GUID-herstel', async () => {
  const { store } = await openInStore(duplicateGuidMetadata('oude basislijn'), 'gedeelde-id-met-oude-basislijn.ifc', both);
  const state = store.getState();
  const secondId = state.tasks.find(task => task.name === b.name)!.id;
  assert.equal(state.baselines[0]?.tasks[0]?.taskId, secondId);
  assert.ok(state.ifcSource?.stepRepairs?.globalIds?.size === 1);
  const written = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const reopened = await openInStore(written.bytes, 'oude-basislijn-heropend.ifc', both);
  assert.equal(reopened.store.getState().baselines[0]?.tasks[0]?.taskId, secondId);
  assert.equal(notices(reopened.store).length, 0);
});

for (const kind of ['taaktypes', 'basislijn'] as const) {
  for (const edited of [false, true]) await check(`IFC bewaart GlobalId-metadata van ${kind} (${edited ? 'na taakbewerking' : 'kopie'})`, async () => {
    const { store } = await openInStore(duplicateGuidMetadata(kind), 'gedeelde-id-met-metadata.ifc', both);
    const state = store.getState();
    assert.ok(state.ifcSource?.foreign && state.ifcSource.stepRepairs?.globalIds?.size === 1);
    const unrelated = state.tasks.find(task => task.name === other.name)!;
    if (edited) state.updateTask(unrelated.id, { name: 'Andere taak gewijzigd' });
    const checkMetadata = (saved: ReturnType<Store['getState']>) => {
      const ids = [a, b].map(original => saved.tasks.find(task => task.name === original.name)!.id);
      if (kind === 'taaktypes') {
        assert.deepEqual(ids.map(id => saved.tasks.find(task => task.id === id)?.customTaskTypeId), ['2257-werftype', '2257-werftype']);
      } else {
        assert.deepEqual(saved.baselines.find(baseline => baseline.id === '2257-basislijn')?.tasks.map(task => [task.taskId, task.duration]),
          [[ids[0], 1], [ids[1], 2]]);
      }
    };
    checkMetadata(store.getState());
    const inputAfter = buildWriteIFCInput(store.getState(), 'merge');
    const written = await prepareIfcWrite(inputAfter, state.ifcSource);
    const opened = await openInStore(written.bytes, 'metadata-heropend.ifc', both);
    checkMetadata(opened.store.getState());
    assert.deepEqual(stateOf(opened.store), stateOf(store));
    assert.equal(notices(opened.store).length, 0);
  });
}

for (const [edited, anchor] of [[false, 'DATA;\n'], [true, 'DATA;\n'], [true, '#98=']] as const) await check(`een verdwenen IFC-nest behoudt zijn broncommentaar (${edited ? `na taakbewerking bij ${anchor.trim()}` : 'kopie'})`, async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
  const comments = ['/* Meetpunt: peil 17,45 m. */', '/* Origineel #104, vóór de inmeting. */'];
  const nest = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-met-meetnotities')}',#168,$,$,#131,(${comments[0]}#104\r\n\t${comments[1]}));`;
  const source = encode(original.replace(anchor, anchor === '#98=' ? `${nest}\n${anchor}` : `${anchor}${nest}\n`));
  const { store } = await openInStore(source, 'leeg-nest-met-meetnotities.ifc', both);
  const state = store.getState();
  const ifcSource = state.ifcSource;
  assert.ok(ifcSource && ifcSource.stepRepairs?.nestMembers?.has('90000'));
  if (edited) state.updateTask(state.tasks.find(task => task.name === 'Wand B bouwen')!.id, { name: 'Gewijzigde wand B' });
  const inputAfter = buildWriteIFCInput(store.getState(), 'merge');
  const { bytes } = await prepareIfcWrite(inputAfter, ifcSource);
  const text = new TextDecoder().decode(bytes);
  assert.equal(scanForeignStep(bytes).chunkOf('90000'), -1);
  const retained = comments.join('\r\n\t');
  assert.ok(text.includes(edited ? retained : `${anchor}${retained}\n`));
  await assert.rejects(checkMergeOutput(encode(text.replace(comments[0], '')), inputAfter, ifcSource),
    error => error instanceof MergeNeedsPhase2Error && error.cases.some(item => /broncommentaar/i.test(item.detail)));
  const reopened = await openInStore(bytes, 'meetnotities-heropend.ifc', both);
  assert.equal(notices(reopened.store).length, 0);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
});

await check('een geciteerd STEP-nummer op de limiet beperkt taakidentiteitsherstel niet', async () => {
  const source = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const marker = 'Vendor reference #2147483647';
  const damaged = encode(source.replace("FILE_DESCRIPTION(('", `FILE_DESCRIPTION(('${marker} `));
  const { store } = await openInStore(damaged, 'referentie-in-kop.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.internalTaskIds?.size);
  const written = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  assert.ok(new TextDecoder().decode(written.bytes).includes(marker));
  const reopened = await openInStore(written.bytes, 'referentie-in-kop-heropend.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
  assert.equal(notices(reopened.store).length, 0);
});

await check('IFC-taakidentiteitsherstel gebruikt geen bestaand STEP-nummer of los verwijzingsdoel', async () => {
  const source = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const foreign = "#90000=IFCPROPERTYSINGLEVALUE('VendorTag',$,IFCLABEL('bronmetadata'),#90005);";
  const damaged = encode(source.replace('DATA;\n', `DATA;\n${foreign}\n`));
  const { store } = await openInStore(damaged, 'los-nummer-op-limiet.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.internalTaskIds?.size);
  const written = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const index = scanForeignStep(written.bytes);
  assert.equal(index.chunkOf('90005'), -1);
  assert.ok(index.chunkOf('90006') >= 0);
  assert.ok(new TextDecoder().decode(written.bytes).includes(foreign));
  const reopened = await openInStore(written.bytes, 'los-nummer-heropend.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
});

await check('IFC-taakidentiteitsherstel weigert een echt STEP-nummer op de limiet getypeerd', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const foreign = "#90000=IFCPROPERTYSINGLEVALUE('VendorTag',$,IFCLABEL('bronmetadata'),#2147483647);";
  const { store } = await openInStore(encode(original.replace('DATA;\n', `DATA;\n${foreign}\n`)), 'volledige-nummering.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.internalTaskIds?.size);
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => item.kind === 'id-te-groot'));
});

function wallTaskTypes(owners: string): string {
  const oldGuid = '22icVZXFsEZ1Ius5rjnii6';
  const repairedGuid = ifcGuid128(`task-globalid-repair:${oldGuid}:2:0`);
  return [
    `#90050=IFCPROPERTYSINGLEVALUE('TaskTypes',$,IFCTEXT('{"definitions":[{"id":"vendor-old","name":"Vendor"}],"taskTypeIds":{"${oldGuid}":"vendor-old","${repairedGuid}":"vendor-new"}}'),$);`,
    "#90051=IFCPROPERTYSET('2Wq9Ov6Hn5fw6bM0bgDK2X',$,'OPS_TaskTypes',$,(#90050));",
    `#90052=IFCRELDEFINESBYPROPERTIES('2Wq9Ov6Hn5fw6bM0bgDK2Y',$,$,$,(${owners}),#90051);`,
  ].join('\n');
}

await check('GUID-herstel laat OPS-taaktypemetadata van alleen een wand intact', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const vendor = wallTaskTypes('#30');
  const damaged = encode(original.replace('DATA;\n', `DATA;\n${vendor}\n`));
  const { store } = await openInStore(damaged, 'wand-taaktypen.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.globalIds?.size === 1);
  const writeInput = buildWriteIFCInput(state, 'merge');
  const { bytes } = await prepareIfcWrite(writeInput, state.ifcSource);
  const saved = new TextDecoder().decode(bytes);
  assert.ok(saved.includes(vendor));
  await assert.rejects(checkMergeOutput(encode(saved.replace('vendor-new', 'vendor-wijziging')), writeInput, state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error);
  const reopened = await openInStore(bytes, 'wand-taaktypen-heropend.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
});

await check('GUID-herstel weigert taaktypemetadata die ook aan een wand hangt', async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const vendor = wallTaskTypes('#104,#30');
  const { store } = await openInStore(encode(original.replace('DATA;\n', `DATA;\n${vendor}\n`)), 'gedeelde-wand-taaktypen.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.globalIds?.size === 1);
  assert.ok(state.tasks.some(task => task.customTaskTypeId === 'vendor-old'));
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource),
    (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => item.kind === 'bronherstel' && item.sourceId === 90051));
});

for (const note of ['/* Origineel vóór de inmeting. */', '/* Origineel #104, vóór de inmeting. */']) {
  await check(`een bronnotitie blijft na herstel, heropenen en taakbewerking: ${note}`, async () => {
    const original = readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'utf8');
    const nest = `#90000=IFCRELNESTS('${ifcGuid128('leeg-nest-met-meetnotitie')}',#168,$,$,#131,(${note}#104));`;
    const { store } = await openInStore(encode(original.replace('#98=', `${nest}\n#98=`)), 'meetnotitie.ifc', both);
    const state = store.getState();
    assert.ok(state.ifcSource && state.ifcSource.stepRepairs?.nestMembers?.has('90000'));
    const first = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
    assert.ok(new TextDecoder().decode(first.bytes).includes(note));
    const { store: reopened } = await openInStore(first.bytes, 'meetnotitie-heropend.ifc', both);
    const restored = reopened.getState();
    assert.ok(restored.ifcSource);
    assert.equal(restored.ifcSource.stepRepairs, undefined);
    restored.updateTask(restored.tasks.find(task => task.name === 'Wand B bouwen')!.id, { name: 'Gewijzigde wand B' });
    const writeInput = buildWriteIFCInput(reopened.getState(), 'merge');
    const second = await prepareIfcWrite(writeInput, restored.ifcSource);
    const saved = new TextDecoder().decode(second.bytes);
    assert.equal(saved.split(note).length, 2);
    await assert.rejects(checkMergeOutput(encode(saved.replace(note, '')), writeInput, restored.ifcSource),
      (error: unknown) => error instanceof MergeNeedsPhase2Error && error.cases.some(item => /broncommentaar/i.test(item.detail)));
    const final = await openInStore(second.bytes, 'meetnotitie-bewerkt.ifc', both);
    assert.ok(final.store.getState().tasks.some(task => task.name === 'Gewijzigde wand B'));
  });
}

for (const id of ['179', '17\n9']) await check(`taakidentiteitsherstel reserveert het verborgen STEP-nummer ${JSON.stringify(id)}`, async () => {
  const original = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const hidden = `/* Vendor *\n/ #${id}=IFCPROPERTYSINGLEVALUE('VendorTag',$,IFCLABEL('enige vendorwaarde'),$); /* einde */\n`;
  const damaged = encode(original.replace('#30=IFCWALL', `${hidden}#30=IFCWALL`));
  const { store } = await openInStore(damaged, 'verborgen-bronrecord.ifc', both);
  const state = store.getState();
  assert.ok(state.ifcSource?.stepRepairs?.internalTaskIds?.size);
  const { bytes } = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource);
  const saved = new TextDecoder().decode(bytes);
  assert.ok(saved.includes(hidden));
  const step = Array.from(saved).filter(char => !isStepControl(char.charCodeAt(0))).join('');
  assert.equal(step.split('#179=').length, 2);
  const reopened = await openInStore(bytes, 'verborgen-bronrecord-heropend.ifc', both);
  assert.deepEqual(stateOf(reopened.store), stateOf(store));
});

await check('het IFCX-profiel beschrijft de voorkeur, terugval en weigering bij twee ouders', async () => {
  const profile = readFileSync('docs/ifcx-profiel.md', 'utf8');
  assert.match(profile, /eigen IFCX[^.]*openaec::ops::task/i);
  assert.match(profile, /vreemde IFCX[^.]*openaec::planning::activity/i);
  assert.match(profile, /andere ouder[^.]*zonder cyclus/i);
  assert.match(profile, /weigert[^.]*geen[^.]*cycl/i);
});

checkVoltooid();
process.exitCode = failures ? 1 : 0;
