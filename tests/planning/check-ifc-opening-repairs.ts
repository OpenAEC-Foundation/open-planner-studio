import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceAnchorDate } from '@/engine/externalLinks';
import { readIFC } from '@/services/ifc/ifcReader';
import { ifcGuid128, ifcObjectSeed, writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { withRecoveryIdentities } from '@/services/recovery/recoveryIdentity';
import { readIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { ATTRIBUTE } from '@/services/ifc/ifcx/profile';
import { pathOfGlobalId } from '@/services/ifc/ifcx/identityPath';
import { serializeIfcx, type IfcxDocument } from '@/services/ifc/ifcx/projection';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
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
  await assert.rejects(prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource), /#90000/);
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

await check('een herstelde taak krijgt geen GlobalId dat al bij een bewaarde wand hoort', async () => {
  const source = readFileSync('tests/fixtures/ifc-foreign/dubbele-globalids.ifc', 'utf8');
  const taskGuid = '22icVZXFsEZ1Ius5rjnii6';
  const wallGuid = ifcGuid128(`task-globalid-repair:${taskGuid}:2:0`);
  const bytes = encode(source.replace("#30=IFCWALL('1aALy$zGOcIqnTsDxwVNtC'", `#30=IFCWALL('${wallGuid}'`));
  const { store } = await openInStore(bytes, 'dubbele-taak-met-bewaarconflict.ifc', both);
  const state = store.getState();
  const repaired = state.tasks.find(task => task.name === 'Wand B bouwen')!;
  assert.equal(state.ifcGlobalIds?.[ifcObjectSeed('task', repaired.id)], ifcGuid128(`task-globalid-repair:${taskGuid}:2:1`));
  const prepared = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!);
  const index = scanForeignStep(prepared.bytes);
  assert.equal(index.globalId(index.chunkOf('30')), wallGuid);
});

checkVoltooid();
process.exitCode = failures ? 1 : 0;
