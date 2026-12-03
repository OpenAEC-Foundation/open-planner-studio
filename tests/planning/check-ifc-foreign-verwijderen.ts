import assert from 'node:assert/strict';
import { castDraft } from 'immer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMergeOutput, MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { replaceRefsOutsideText } from '@/services/ifc/foreign/lossCheck';
import { validateMergeOutput } from '@/services/ifc/foreign/mergeValidation';
import { applyForeignRule, foreignChangeCount, goneStepIds, newForeignChangeCount, type ForeignChange, type ForeignReferences } from '@/services/ifc/foreign/changeList';
import { foreignChangeList, foreignReferences } from '@/services/ifc/foreign/foreignReferences';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { classify } from '@/services/ifc/foreign/classify';
import { scanForeignToOpen } from '@/services/ifc/foreign/foreignScan';
import { planningCanon } from '@/services/ifc/foreign/planningCanon';
import { cloneDomain, lossProbe, mergeProblems, openForeign, settle, shownAfterOpen } from './ifcMergeKern';
import { bareBytes, loadStore, openInStore, TRIAS_FILES } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { twoTasksAndChain } from './ifcTwoTasksChain';
import { RENAME_FIXTURE } from './ifcHistoryMatrix';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { IFC_BUILDING_MODEL_TYPES } from '@/services/ifc/ifcBuildingModelTypes';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { arrayAndCollectionOperations } from './operationCount';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
const text = (name: string) => readFileSync(join(root, name), 'utf8');
const encode = (content: string) => new TextEncoder().encode(content);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const guid = (label: string) => label.padEnd(22, '0').slice(0, 22);
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};
const lineOf = (bytes: Uint8Array, id: number) => new RegExp(`^#${id}=.*$`, 'm').exec(decode(bytes))?.[0];
const opsAppLines = (bytes: Uint8Array) => (decode(bytes).match(/^#\d+=IFCAPPLICATION\(.*$/gm) ?? []).filter(l => l.endsWith(`,'OPS');`));
const listed = (changes: readonly ForeignChange[] | undefined) => (changes ?? []).map(c => `${c.kind} #${c.id}`);

function writeIfcPair(name: string, sourceKind: 'bron' | 'bron-ongeldig', source: Uint8Array, output: Uint8Array) {
  const directory = process.env.OPS_IFC_UITVOER_MAP;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${name}.${sourceKind}.ifc`), source);
  writeFileSync(join(directory, `${name}.uitvoer.ifc`), output);
}

let passed = 0, failed = 0;
async function check(label: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const taskId = (opened: Opened, name: string) => {
  const task = opened.store.getState().tasks.find(t => t.name === name);
  assert(task, `taak ${name}`);
  return task.id;
};
const save = (opened: Opened) => prepareIfcWrite(cloneDomain(opened.snapshot(opened.store)), opened.store.getState().ifcSource!);
const notices = (opened: Opened) => opened.store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.foreignLinksDropped');

const R4 = decode(await settle(encode(text('tests/fixtures/ifc-foreign/council/r4-k1.ifc'))));

await check('plan: 4D-bestand, taak met IfcRelAssignsToProduct wissen, opslaan: de relatie vervalt, de rest byte-gelijk, melding met het aantal', async () => {
  const opened = await openInStore(encode(R4));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().deleteTask(taskId(opened, 'Externe bronactiviteit'));
  const [notice] = notices(opened);
  assert.equal(notice?.messageKey, 'notifications.foreignLinksDropped');
  assert.equal(notice.params?.count, 1);
  const prepared = await save(opened);
  writeIfcPair('r4-k1', 'bron', source.bytes, prepared.bytes);
  assert.deepEqual(listed(prepared.foreignChanges), ['vervallen #905']);
  assert.equal(prepared.foreignChanges!.length, notice.params?.count, 'de melding bij het wissen en het opslaan tellen hetzelfde');
  assert.equal(lineOf(prepared.bytes, 905), undefined, 'de relatie is weg');
  assert.equal(lineOf(prepared.bytes, 904), lineOf(source.bytes, 904), 'de wand blijft (regel 4)');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes, prepared.foreignChanges), []);
});

const EIGEN = twoTasksAndChain(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'));
const ALL_DROPPED_FOR_SET_UP_SITE = ['vervallen #9001', 'vervallen #9002', 'gewijzigd #9003', 'vervallen #9004', 'vervallen #9005', 'vervallen #9006', 'vervallen #9009'];

await check('gecodeerde omschrijving blijft staan bij het verwijderen van een modelkoppeling', async () => {
  const source = EIGEN.replace(/^#9003=.*$/m, line => line.replace(
    ",$,$,$,(#51,#53),$,#354);", ",$,$,'Section \\S\\' note',(#51,#53),$,#354);",
  ));
  assert.notEqual(source, EIGEN);
  const opened = await openInStore(encode(source));
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  const prepared = await save(opened);
  assert.deepEqual(listed(prepared.foreignChanges), ALL_DROPPED_FOR_SET_UP_SITE);
  const before = lineOf(encode(source), 9003)!;
  assert.equal(lineOf(prepared.bytes, 9003), before.replace('(#51,#53)', '(#53)'));
  assert.equal(lineOf(prepared.bytes, 354), lineOf(encode(source), 354));
  const reopened = await openForeign(prepared.bytes);
  const task = reopened.tasks.find(t => t.name === 'Demolish existing extension');
  assert.ok(task);
  assert.equal(reopened.ifcSource?.elementLinks.get(task.id)?.some(link => link.target === '242F3AJ$ylGv3IUzUFH5GZ' && link.found), true);
});

const eigenMetResourceRelatie = (leden: string) => encode(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'),
  [`#90008=IFCRELASSIGNSTORESOURCE('${guid('1VreemdeToewijzing')}',$,$,$,(${leden}),$,#109);`]));

function hernummerPlanning(bytes: Uint8Array, ids: ReadonlyMap<number, number>): Uint8Array {
  const index = scanForeignStep(bytes), { classes } = classify(index);
  const parts: string[] = [];
  for (let i = 0; i < index.count; i++) {
    const line = decode(bytes.subarray(index.start(i), index.end(i)));
    parts.push(classes[i] === 1 ? replaceRefsOutsideText(line, id => ids.has(id) ? `#${ids.get(id)}` : undefined) : line);
  }
  return encode(parts.join(''));
}

await check('uitvoercontrole weigert de verwisselde taken #55 en #57 achter ongewijzigde #90008', async () => {
  const opened = await openInStore(eigenMetResourceRelatie('#55'));
  const state = opened.store.getState(), source = state.ifcSource!;
  state.updateTask(taskId(opened, 'Earthworks for extension'), { name: 'Gewijzigde taak' });
  const input = cloneDomain(opened.snapshot(opened.store));
  const prepared = await save(opened);
  const controle = hernummerPlanning(prepared.bytes, new Map([[57, 90050]]));
  assert.notEqual(lineOf(controle, 90050), undefined);
  assert.equal(lineOf(controle, 55), lineOf(prepared.bytes, 55));
  assert.equal(lineOf(controle, 90008), lineOf(source.bytes, 90008));
  await checkMergeOutput(controle, input, source);

  const wissel = hernummerPlanning(prepared.bytes, new Map([[55, 57], [57, 55]]));
  assert.equal(lineOf(wissel, 90008), lineOf(source.bytes, 90008));
  assert.match(lineOf(wissel, 55)!, /^#55=IFCTASK\('1n\$lOdfCwYOPEw0xCwJfs4'/);
  await assert.rejects(checkMergeOutput(wissel, input, source), (error: unknown) =>
    error instanceof MergeNeedsPhase2Error && error.cases.some(c => c.kind === 'uitvoer-controle' && /#90008.*#55/.test(c.detail)));
});

const fundamentGuid = '1qOfn8Yx3kGTKbDGoubasg';
const grondwerkGuid = '1n$lOdfCwYOPEw0xCwJfs4';
const taakGuid = (bestand: Uint8Array, nr: number, globalId: string) => encode(decode(bestand).replace(
  new RegExp(`^#${nr}=IFCTASK\\('[^']*',`, 'm'), () => `#${nr}=IFCTASK('${globalId}',`));

for (const escape of ['\\X\\31', '\\X2\\0031\\X0\\']) {
  await check(`opslaan na hernoemen behoudt het doel met GlobalId in STEP-vorm ${escape}`, async () => {
    const bron = taakGuid(eigenMetResourceRelatie('#55'), 55, escape + fundamentGuid.slice(1));
    const opened = await openInStore(bron);
    assert(opened.store.getState().ifcSource?.foreign);
    const id = taskId(opened, '2. Foundations & structure');
    opened.store.getState().updateTask(id, { name: 'Gewijzigde fundering' });
    const prepared = await save(opened);
    assert(lineOf(prepared.bytes, 55)?.startsWith(`#55=IFCTASK('${fundamentGuid}',`));
    assert.equal(lineOf(prepared.bytes, 90008), lineOf(bron, 90008));
    assert.equal(taskId(await openInStore(prepared.bytes), 'Gewijzigde fundering'), id);
  });
}

const kalenderBron = decode(eigenMetResourceRelatie('#38'));
const kalenderGuid = '2GA09wPbkE$RrSwEmUNTsf';
const gelijkeKalenderwaarde = [
  ['IfcPerson.Identification', 90009, withLines(kalenderBron, [
    `#90009=IFCPERSON('${kalenderGuid}',$,'Persoon',$,$,$,$,$);`,
  ])],
  ['IfcWall.GlobalId', 354, kalenderBron.replace(/^#354=IFCWALL\('[^']+'/m, () => `#354=IFCWALL('${kalenderGuid}'`)],
] as const;

for (const [veld, vreemdId, bronTekst] of gelijkeKalenderwaarde) {
  await check(`opslaan na hernoemen behoudt de vreemde kalenderverwijzing bij gelijke ${veld}`, async () => {
    const bron = encode(bronTekst);
    const opened = await openInStore(bron);
    assert(opened.store.getState().ifcSource?.foreign);
    const id = taskId(opened, '2. Foundations & structure');
    const vreemdeRegel = lineOf(bron, vreemdId);
    assert(vreemdeRegel?.includes(`'${kalenderGuid}'`));
    opened.store.getState().updateTask(id, { name: 'Gewijzigde fundering' });
    const prepared = await save(opened);
    assert.equal(lineOf(prepared.bytes, 90008), lineOf(bron, 90008));
    assert.equal(lineOf(prepared.bytes, vreemdId), vreemdeRegel);
    assert(lineOf(prepared.bytes, 38)?.startsWith(`#38=IFCWORKCALENDAR('${kalenderGuid}',`));
    assert.equal(taskId(await openInStore(prepared.bytes), 'Gewijzigde fundering'), id);
  });
}

for (const globalId of [grondwerkGuid, '\\X2\\0031\\X0\\' + grondwerkGuid.slice(1)]) {
  await check(`uitvoercontrole weigert de verwisselde taken achter #90008 met gedeelde GlobalId ${globalId}`, async () => {
    const bron = taakGuid(eigenMetResourceRelatie('#55'), 55, grondwerkGuid);
    const opened = await openInStore(bron);
    const source = opened.store.getState().ifcSource!;
    const input = cloneDomain(opened.snapshot(opened.store));
    const wissel = taakGuid(hernummerPlanning(bron, new Map([[55, 57], [57, 55]])), 57, globalId);
    assert.equal(lineOf(wissel, 90008), lineOf(bron, 90008));
    assert.match(lineOf(wissel, 55)!, /'Earthworks for extension'/);
    await assert.rejects(checkMergeOutput(wissel, input, source), (error: unknown) =>
      error instanceof MergeNeedsPhase2Error && error.cases.some(c => c.kind === 'uitvoer-controle' && /#90008.*#55/.test(c.detail)));
  });
}

await check('uitvoercontrole accepteert een gedeelde GlobalId bij dezelfde interne taakidentiteit', async () => {
  const bron = taakGuid(eigenMetResourceRelatie('#55'), 55, grondwerkGuid);
  const opened = await openInStore(bron);
  const source = opened.store.getState().ifcSource!;
  const input = cloneDomain(opened.snapshot(opened.store));
  await checkMergeOutput(bron.slice(), input, source);
  await checkMergeOutput(taakGuid(bron, 57, '\\X2\\0031\\X0\\' + grondwerkGuid.slice(1)), input, source);
});

await check('uitvoercontrole volgt canonieke doelen zonder GlobalId bij hernummering en herkent een ander doel', async () => {
  const bron = encode(decode(eigenMetResourceRelatie('#55')).replace(
    /^#(55|57)=IFCTASK\('[^']*',/gm, '#$1=IFCTASK($,').replace(
    /^#54=IFCTASKTIME\('[^']*',\.PREDICTED\.,/m, "#54=IFCTASKTIME('1234567890123456789012',$,"));
  const index = scanForeignStep(bron), classification = classify(index);
  for (const id of ['55', '57']) {
    assert.equal(classification.classes[index.chunkOf(id)], 1);
    assert.equal(index.globalId(index.chunkOf(id)), '');
  }
  const problems = (bytes: Uint8Array) => validateMergeOutput(index, classification, bron, bytes).problems;
  assert.deepEqual(problems(hernummerPlanning(bron, new Map([[54, 90050]]))), []);
  const andereTaaktijd = encode(decode(bron).replace(/^#54=.*$/m, lineOf(bron, 54)!.replace('P0Y0M16D', 'P0Y0M17D')));
  assert(problems(andereTaaktijd).some(detail => /#90008.*#55/.test(detail)));
  const wissel = hernummerPlanning(bron, new Map([[55, 57], [57, 55]]));
  assert.equal(lineOf(wissel, 90008), lineOf(bron, 90008));
  assert(problems(wissel).some(detail => /#90008.*#55/.test(detail)));
});

await check('uitvoercontrole accepteert een gewist lijstlid en controleert elk overgebleven doel', async () => {
  const opened = await openInStore(eigenMetResourceRelatie('#53,#55,#57'));
  const state = opened.store.getState(), source = state.ifcSource!;
  state.deleteTask(taskId(opened, 'Earthworks for extension'));
  const input = cloneDomain(opened.snapshot(opened.store));
  const prepared = await save(opened);
  assert.deepEqual(listed(prepared.foreignChanges), ['gewijzigd #90008']);
  const regel = lineOf(prepared.bytes, 90008);
  assert.match(regel!, /\(#53,#55\)/);
  await checkMergeOutput(prepared.bytes, input, source, undefined, prepared.foreignChanges);
  const wissel = hernummerPlanning(prepared.bytes, new Map([[55, 59], [59, 55]]));
  assert.equal(lineOf(wissel, 90008), regel);
  await assert.rejects(checkMergeOutput(wissel, input, source, undefined, prepared.foreignChanges), (error: unknown) =>
    error instanceof MergeNeedsPhase2Error && error.cases.some(c => c.kind === 'uitvoer-controle' && /#90008.*#55/.test(c.detail)));
});

await check('regels 1 tot en met 4 in één opslag, en wat niet op de lijst staat is byte-gelijk', async () => {
  const opened = await openInStore(encode(EIGEN));
  const source = opened.store.getState().ifcSource!;
  assert(source.foreignReferences, 'de bron kent de verwijzingen van de andere programma\'s');
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  assert.equal(notices(opened)[0]?.params?.count, 7);
  const prepared = await save(opened);
  writeIfcPair('eigen', 'bron-ongeldig', source.bytes, prepared.bytes);
  assert.deepEqual(listed(prepared.foreignChanges), ALL_DROPPED_FOR_SET_UP_SITE);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes, prepared.foreignChanges), []);
  const bronApps = opsAppLines(source.bytes);
  assert.equal(bronApps.length, 1, 'de bron heeft één eigen IfcApplication');
  const uitvoerApps = opsAppLines(prepared.bytes);
  assert.equal(uitvoerApps.length, 1, 'de uitvoer heeft precies één IfcApplication met ApplicationIdentifier OPS');
  assert.equal(uitvoerApps[0], bronApps[0], 'de eigen IfcApplication uit de bron is hergebruikt, er staat geen tweede');
  for (const id of [393, 354, 9007, 9008]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} blijft staan (regel 4)`);
  const changed = prepared.foreignChanges!.find(c => c.id === 9003)!;
  assert(changed.kind === 'gewijzigd');
  assert.equal(decode(changed.oldBytes).trim(), lineOf(source.bytes, 9003), 'de oude bytes zijn die van de bron');
  assert.equal(decode(changed.kind === 'gewijzigd' ? changed.newBytes : new Uint8Array()).trim(),
    `#9003=IFCRELASSIGNSTOPRODUCT('${guid('1RegelEenTweeLeden')}',$,$,$,(#53),$,#354);`, 'regel 1: alleen het lid gaat eruit');
  assert.equal(lineOf(prepared.bytes, 9003), decode(changed.kind === 'gewijzigd' ? changed.newBytes : new Uint8Array()).trim());
  const reopened = await openForeign(prepared.bytes);
  assert.equal(planningCanon(cloneDomain(reopened)), planningCanon(cloneDomain(await shownAfterOpen(cloneDomain(opened.snapshot(opened.store))))),
    'heropenen geeft dezelfde planning');
  const again = await prepareIfcWrite(cloneDomain(reopened), reopened.ifcSource!);
  assert.equal(again.foreignChanges, undefined, 'een tweede opslag zonder bewerking heeft geen wijzigingslijst');
  assert.deepEqual(again.bytes, prepared.bytes, 'een tweede opslag zonder bewerking verandert niets');
  assert.deepEqual(prepared.source.foreignReferences, reopened.ifcSource!.foreignReferences, 'de nieuwe bron kent dezelfde verwijzingen als heropenen');
  assert.deepEqual([...prepared.source.classes], [...reopened.ifcSource!.classes], 'de nieuwe bron heeft dezelfde klassen als heropenen');
  opened.store.setState(s => { s.ifcSource = castDraft(prepared.source); });
  opened.store.getState().setProject({ description: 'na het wissen' });
  const next = await save(opened);
  assert.equal(next.foreignChanges, undefined, 'een volgende opslag met een bewerking op de nieuwe bron');
  assert.deepEqual(mergeProblems(prepared.bytes, next.bytes), []);
  assert.equal(opsAppLines(next.bytes).length, 1, 'ook de volgende opslag schrijft geen tweede IfcApplication OPS');
});

await check('uitvoer van vóór de fix met dubbele OPS-applicatie: heropenen, bewerken en opslaan laat het duplicaat vallen', async () => {
  const opened = await openInStore(encode(text('tests/fixtures/ifc-foreign/eigen-plus-model-oud-dubbel.ifc')));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('5')], 2, 'de bewaarde OPS-applicatie #5 is C');
  assert.equal(cls.classes[index.chunkOf('9281')], 1, 'het writer-gegenereerde duplicaat #9281 is P');
  assert.equal(index.application(index.chunkOf('9281'))?.version, '0.2');
  opened.store.getState().setProject({ description: 'bewerkte uitvoer van vóór de fix' });
  const prepared = await save(opened);
  assert.equal(prepared.foreignChanges, undefined);
  assert.deepEqual(opsAppLines(prepared.bytes), [`#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');`],
    'precies de bewaarde OPS-applicatie staat in de uitvoer');
  assert.equal(lineOf(prepared.bytes, 9281), undefined, 'het duplicaat is weg');
  assert.equal(lineOf(prepared.bytes, 9280), undefined, 'zijn développeurorganisatie is weg');
  const taskStep = source.stepIds[`task:${taskId(opened, 'Demolish existing extension')}`]!;
  const historyRef = Number(/^#\d+=IFCTASK\('[^']*',#(\d+),/.exec(lineOf(prepared.bytes, taskStep)!)![1]);
  assert.match(lineOf(prepared.bytes, historyRef)!, /^#\d+=IFCOWNERHISTORY\(#\d+,#5,/,
    'de owner history van een opgeslagen taak wijst naar #5');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(planningCanon(cloneDomain(reopened)), planningCanon(cloneDomain(await shownAfterOpen(cloneDomain(opened.snapshot(opened.store))))),
    'heropenen geeft dezelfde planning');
  const again = await prepareIfcWrite(cloneDomain(reopened), reopened.ifcSource!);
  assert.deepEqual(opsAppLines(again.bytes), opsAppLines(prepared.bytes), 'een volgende opslag schrijft geen tweede OPS-applicatie');
  assert.deepEqual(again.bytes, prepared.bytes, 'een volgende opslag zonder bewerking verandert niets');
});

const OUD_DUBBEL = text('tests/fixtures/ifc-foreign/eigen-plus-model-oud-dubbel.ifc');

await check('uitvoer van vóór de fix met een gedeelde développeurorganisatie: opslaan lukt en hergebruikt #5', async () => {
  const shared = OUD_DUBBEL.replace("#9281=IFCAPPLICATION(#9280,'0.2','Open Planner Studio','OPS');",
    "#9281=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');");
  const opened = await openInStore(encode(shared));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('5')], 2, 'de bewaarde OPS-applicatie #5 is C');
  assert.equal(cls.classes[index.chunkOf('9281')], 1, 'het duplicaat #9281 is P');
  assert.equal(index.refAt(index.chunkOf('9281'), 0), index.chunkOf('4'), 'beide OPS-applicaties delen #4');
  opened.store.getState().setProject({ description: 'gedeelde développeurorganisatie' });
  const prepared = await save(opened);
  assert.deepEqual(opsAppLines(prepared.bytes), [`#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');`],
    'precies de bewaarde OPS-applicatie staat in de uitvoer');
  assert.equal(lineOf(prepared.bytes, 9281), undefined, 'het duplicaat is weg');
  assert.equal(lineOf(prepared.bytes, 4), lineOf(source.bytes, 4), 'de gedeelde organisatie is niet verwijderd');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'gedeelde développeurorganisatie', 'na heropenen staat de bewerking erin');
});

await check('uitvoer van vóór de fix met een andere naam voor de bewaarde développeur: de writer schrijft eigen records, zoals main', async () => {
  const otherName = OUD_DUBBEL.replace("#4=IFCORGANIZATION($,'OpenAEC Foundation',$,$,$);",
    "#4=IFCORGANIZATION($,'OpenAEC Ontwikkeling',$,$,$);");
  const opened = await openInStore(encode(otherName));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('5')], 2, 'de bewaarde OPS-applicatie #5 is C');
  assert.equal(cls.classes[index.chunkOf('9281')], 1, 'het duplicaat #9281 is P');
  opened.store.getState().setProject({ description: 'andere naam voor de bewaarde développeur' });
  const prepared = await save(opened);
  const outApps = opsAppLines(prepared.bytes);
  assert.equal(outApps.length, 2, 'de bewaarde #5 en het eigen record van de writer staan er allebei, zoals op main');
  assert(outApps.some(l => l.startsWith('#5=')), 'de bewaarde applicatie #5 staat erbij');
  assert.equal(lineOf(prepared.bytes, 4), lineOf(source.bytes, 4), 'de bewaarde organisatie #4 blijft byte-gelijk staan');
  const taskStep = source.stepIds[`task:${taskId(opened, 'Demolish existing extension')}`]!;
  const historyRef = Number(/^#\d+=IFCTASK\('[^']*',#(\d+),/.exec(lineOf(prepared.bytes, taskStep)!)![1]);
  const ownerApp = Number(/^#\d+=IFCOWNERHISTORY\(#\d+,#(\d+),/.exec(lineOf(prepared.bytes, historyRef)!)![1]);
  assert.notEqual(ownerApp, 5, 'de owner history van een opgeslagen taak wijst naar het eigen record van de writer, niet naar #5');
  assert(outApps.some(l => l.startsWith(`#${ownerApp}=`)), 'dat eigen record staat in de uitvoer');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'andere naam voor de bewaarde développeur', 'na heropenen staat de bewerking erin');
});

const RealDate = globalThis.Date;
const shiftedClock = (ms: number) => class extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(RealDate.now() + ms); else super(...(a as [number])); }
  static now(): number { return RealDate.now() + ms; }
} as unknown as DateConstructor;
const saveLater = async (opened: Opened, ms: number) => {
  globalThis.Date = shiftedClock(ms);
  try { return await save(opened); } finally { globalThis.Date = RealDate; }
};
const PLUS_30_DAGEN = 30 * 86_400_000;

await check('uitvoer van vóór de fix met het duplicaat ook als LastModifyingApplication: de writer schrijft eigen records, zoals main', async () => {
  const lastModifying = OUD_DUBBEL.replace("#9282=IFCOWNERHISTORY(#9279,#9281,$,.NOCHANGE.,$,$,$,1794225600);",
    "#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);");
  const opened = await openInStore(encode(lastModifying));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('5')], 2, 'de bewaarde OPS-applicatie #5 is C');
  assert.equal(cls.classes[index.chunkOf('9281')], 1, 'het duplicaat #9281 is P');
  assert.equal(index.refAt(index.chunkOf('9282'), 6), index.chunkOf('9281'), '#9282 noemt #9281 als LastModifyingApplication');
  opened.store.getState().setProject({ description: 'wijzigingsgeschiedenis in de owner history' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-lastmodifying', 'bron', source.bytes, prepared.bytes);
  const outApps = opsAppLines(prepared.bytes);
  assert.equal(outApps.length, 2, 'de bewaarde #5 en het eigen record van de writer staan er allebei, zoals op main');
  assert(outApps.some(l => l.startsWith('#5=')), 'de bewaarde applicatie #5 staat erbij');
  assert.equal(lineOf(prepared.bytes, 5), lineOf(source.bytes, 5), 'de bewaarde applicatie #5 blijft byte-gelijk staan');
  assert(lineOf(prepared.bytes, 9281), 'het duplicaat #9281 staat er nog, als eigen record van de writer');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'wijzigingsgeschiedenis in de owner history', 'na heropenen staat de bewerking erin');
  const taskStep = source.stepIds[`task:${taskId(opened, 'Demolish existing extension')}`]!;
  const historyRef = Number(/^#\d+=IFCTASK\('[^']*',#(\d+),/.exec(lineOf(prepared.bytes, taskStep)!)![1]);
  const historyLine = lineOf(prepared.bytes, historyRef)!;
  const ownerApp = Number(/^#\d+=IFCOWNERHISTORY\(#\d+,#(\d+),/.exec(historyLine)![1]);
  assert.notEqual(ownerApp, 5, 'de owner history van een opgeslagen taak wijst naar het eigen record van de writer, niet naar #5');
  assert(outApps.some(l => l.startsWith(`#${ownerApp}=`)), 'dat eigen record staat in de uitvoer');
  assert.equal(lineOf(prepared.bytes, 9282), lineOf(source.bytes, 9282),
    'de wijzigingsgeschiedenis van #9282 (ChangeAction, LastModifiedDate, LastModifyingUser, LastModifyingApplication #9281) is bewaard');
  const workPlanHistory = Number(/^#42=IFCWORKPLAN\('[^']*',#(\d+),/m.exec(decode(prepared.bytes))![1]);
  assert.equal(workPlanHistory, 9282, 'het bewerkte werkplan houdt zijn vastgelegde 0.2-history #9282 (regel C\'\'\')');
});

const LAST_MODIFYING = OUD_DUBBEL.replace("#9282=IFCOWNERHISTORY(#9279,#9281,$,.NOCHANGE.,$,$,$,1794225600);",
  "#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);");

await check('met de klok 30 dagen later: de meegevoerde history houdt haar CreationDate en alle velden van de bron', async () => {
  const opened = await openInStore(encode(LAST_MODIFYING));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ description: 'opgeslagen 30 dagen na de bron' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(prepared.foreignChanges, undefined);
  for (const id of [9277, 9278, 9279, 9280, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.match(lineOf(prepared.bytes, 9282)!, /,1794225600\);$/, 'CreationDate van #9282 is die van de bron, niet de schrijfklok');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'opgeslagen 30 dagen na de bron', 'na heropenen staat de bewerking erin');
  opened.store.setState(s => { s.ifcSource = castDraft(prepared.source); });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  assert.deepEqual(again.bytes, prepared.bytes, 'een tweede opslag zonder nieuwe bewerking verandert niets');
});

await check('auteur wijzigen: de historische persoon en organisatie van de history blijven byte-gelijk', async () => {
  const opened = await openInStore(encode(LAST_MODIFYING));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ author: 'New auteur' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9277, 9278, 9279, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(lineOf(prepared.bytes, 9277), `#9277=IFCPERSON($,'Contractor',$,$,$,$,$,$);`,
    'de persoon waar LastModifyingUser/OwningUser naar wijst houdt de historische naam');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.author, 'New auteur', 'na heropenen staat de nieuwe auteur erin (uit de projectinstellingen)');
});

await check('alleen het bedrijf wijzigen: de historische organisatie van de history blijft byte-gelijk', async () => {
  const opened = await openInStore(encode(LAST_MODIFYING));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ company: 'Nieuw bedrijf BV' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9277, 9278, 9279, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(lineOf(prepared.bytes, 9278), `#9278=IFCORGANIZATION($,'Van Dijk Construction BV',$,$,$);`,
    'de organisatie waar de history naar wijst houdt de historische naam');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.company, 'Nieuw bedrijf BV', 'na heropenen staat het nieuwe bedrijf erin (uit de projectinstellingen)');
});

const RICH_HISTORY = LAST_MODIFYING
  .replace("#9277=IFCPERSON($,'Contractor',$,$,$,$,$,$);", "#9277=IFCPERSON('C-100','Contractor','Jan',$,$,$,$,$);")
  .replace("#9278=IFCORGANIZATION($,'Van Dijk Construction BV',$,$,$);", "#9278=IFCORGANIZATION($,'Van Dijk Construction BV','Aannemingsbedrijf sinds 1932',$,$);");

await check('auteur wijzigen met een rijke historische persoon: het hele record blijft byte-gelijk', async () => {
  const opened = await openInStore(encode(RICH_HISTORY));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ author: 'New auteur' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9277, 9278, 9279, 9280, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(lineOf(prepared.bytes, 9277), `#9277=IFCPERSON('C-100','Contractor','Jan',$,$,$,$,$);`,
    'Identification en GivenName van de historische persoon blijven staan, geen mix met de nieuwe auteur');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.author, 'New auteur', 'na heropenen staat de nieuwe auteur erin (uit de projectinstellingen)');
  assert.match(decode(prepared.bytes), /IFCPROPERTYSINGLEVALUE\('Author',\$,IFCTEXT\('New auteur'\),\$\)/,
    'de Author-property in de projectinstellingen draagt de nieuwe auteur (de FILE_NAME-kop blijft uit de bron)');
});

await check('alleen het bedrijf wijzigen met een rijke historische organisatie: het hele record blijft byte-gelijk', async () => {
  const opened = await openInStore(encode(RICH_HISTORY));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ company: 'Nieuw bedrijf BV' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9277, 9278, 9279, 9280, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(lineOf(prepared.bytes, 9278), `#9278=IFCORGANIZATION($,'Van Dijk Construction BV','Aannemingsbedrijf sinds 1932',$,$);`,
    'Description van de historische organisatie blijft staan, geen mix met het nieuwe bedrijf');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.company, 'Nieuw bedrijf BV', 'na heropenen staat het nieuwe bedrijf erin (uit de projectinstellingen)');
});

const SHARED_OWNING_USER = LAST_MODIFYING.replace("#6=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793014266);",
  "#6=IFCOWNERHISTORY(#9279,#5,$,.NOCHANGE.,$,$,$,1793014266);");

await check('gedeelde OwningUser met het bewaarde model: de history wijst rechtreeks naar #9279 en de gegenereerde persoon-records vallen weg', async () => {
  const opened = await openInStore(encode(SHARED_OWNING_USER));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('9279')], 2, '#9279 is C (gedeeld met de bewaarde history #6)');
  opened.store.getState().setProject({ description: 'gedeelde OwningUser met het bewaarde model' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(lineOf(prepared.bytes, 9282), lineOf(source.bytes, 9282), '#9282 is byte-gelijk aan de bron');
  assert.match(lineOf(prepared.bytes, 9282)!, /^#9282=IFCOWNERHISTORY\(#9279,/, '#9282 wijst OwningUser naar de gedeelde #9279');
  const persons = decode(prepared.bytes).match(/^#\d+=IFCPERSON\(.*$/gm) ?? [];
  const srcPersons = decode(source.bytes).match(/^#\d+=IFCPERSON\(.*$/gm) ?? [];
  assert.deepEqual(persons, srcPersons,
    'alleen de personen uit de bron staan er; de gegenereerde _person/_org/_personorg zijn weg');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'gedeelde OwningUser met het bewaarde model', 'na heropenen staat de bewerking erin');
});

const SHARED_DEV_ORG = LAST_MODIFYING.replace("#9281=IFCAPPLICATION(#9280,'0.2','Open Planner Studio','OPS');",
  "#9281=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');");

await check('gedeelde ontwikkelaarsorganisatie met het bewaarde model: de applicatie wijst naar #4 en de gegenereerde _apporg valt weg', async () => {
  const opened = await openInStore(encode(SHARED_DEV_ORG));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes);
  assert.equal(index.refAt(index.chunkOf('9281'), 0), index.chunkOf('4'), '#9281 wijst naar de bewaarde organisatie #4');
  opened.store.getState().setProject({ description: 'gedeelde ontwikkelaarsorganisatie' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(lineOf(prepared.bytes, 9281), lineOf(source.bytes, 9281), '#9281 is byte-gelijk aan de bron');
  assert.equal(lineOf(prepared.bytes, 9282), lineOf(source.bytes, 9282), '#9282 is byte-gelijk aan de bron');
  const devOrgs = decode(prepared.bytes).match(/^#\d+=IFCORGANIZATION\(\$,'OpenAEC Foundation'.*$/gm) ?? [];
  assert.deepEqual(devOrgs, [lineOf(prepared.bytes, 4)!, lineOf(prepared.bytes, 9280)!],
    'alleen de bewaarde #4 en de losse #9280 staan er; de gegenereerde _apporg is weg');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'gedeelde ontwikkelaarsorganisatie', 'na heropenen staat de bewerking erin');
});

await check('een aparte historische bewerker via LastModifyingUser (#1463): een description-only save lukt en bewaart haar records', async () => {
  const historical = withLines(LAST_MODIFYING.replace("#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);",
    "#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9292,#9281,1794225600);"), [
    "#9290=IFCPERSON($,'Historische bewerker',$,$,$,$,$,$);",
    "#9291=IFCORGANIZATION($,'Historisch bedrijf BV',$,$,$);",
    "#9292=IFCPERSONANDORGANIZATION(#9290,#9291,$);",
  ]);
  const opened = await openInStore(encode(historical));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes);
  assert.equal(index.refAt(index.chunkOf('9282'), 5), index.chunkOf('9292'), '#9282 noemt #9292 als LastModifyingUser');
  opened.store.getState().setProject({ description: 'alleen de omschrijving bewerkt' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-historische-bewerker', 'bron', source.bytes, prepared.bytes);
  for (const id of [9277, 9278, 9279, 9281, 9282, 9290, 9291, 9292]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.match(lineOf(prepared.bytes, 9282)!, /,#9292,#9281,1794225600\);$/, 'LastModifyingUser van #9282 wijst nog naar #9292');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'alleen de omschrijving bewerkt', 'na heropenen staat de bewerking erin');
});

const OWNING_BEWAARD = LAST_MODIFYING.replace("#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);",
  "#9282=IFCOWNERHISTORY(#9279,#5,$,.MODIFIED.,1794225600,#9279,#9281,1794225600);");
const OWNING_BEWAARD_01 = OWNING_BEWAARD.replace("#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');",
  "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');");

await check('OwningApplication naar de bewaarde #5 (beide apps 0.2): een description-save houdt de eigenaar, stabiel over heropenen en opnieuw opslaan', async () => {
  const opened = await openInStore(encode(OWNING_BEWAARD));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes);
  assert.equal(index.refAt(index.chunkOf('9282'), 1), index.chunkOf('5'), '#9282 noemt #5 als OwningApplication');
  assert.equal(index.refAt(index.chunkOf('9282'), 6), index.chunkOf('9281'), '#9282 noemt #9281 als LastModifyingApplication');
  opened.store.getState().setProject({ description: 'eigenaar #5' });
  const prepared = await save(opened);
  writeIfcPair('oud-dubbel-owning-5', 'bron', source.bytes, prepared.bytes);
  assert.equal(lineOf(prepared.bytes, 5), lineOf(source.bytes, 5), 'de bewaarde #5 staat er byte-gelijk, ongewijzigd');
  assert.equal(lineOf(prepared.bytes, 9282), lineOf(source.bytes, 9282), '#9282 is byte-gelijk aan de bron, OwningApplication blijft #5');
  assert.match(lineOf(prepared.bytes, 9282)!, /^#9282=IFCOWNERHISTORY\(#\d+,#5,/, 'OwningApplication van #9282 is #5');
  assert.equal(opsAppLines(prepared.bytes).length, 2, 'alleen #5 en #9281 staan erin, geen gegenereerde applicatie');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'eigenaar #5', 'na heropenen staat de bewerking erin');
  opened.store.setState(s => { s.ifcSource = castDraft(prepared.source); });
  opened.store.getState().setProject({ description: 'eigenaar #5 opnieuw' });
  const again = await save(opened);
  assert.equal(lineOf(again.bytes, 9282), lineOf(prepared.bytes, 9282), 'na heropenen en opnieuw opslaan wijst OwningApplication nog steeds naar #5');
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.project.description, 'eigenaar #5 opnieuw', 'de tweede bewerking leest terug');
});

const historyRefOf = (bytes: Uint8Array, id: number) => Number(/^#\d+=IFC\w+\('[^']*',#(\d+),/.exec(lineOf(bytes, id) ?? '')?.[1] ?? -1);
const historyFields = (bytes: Uint8Array, id: number) => {
  const m = /^#\d+=IFCOWNERHISTORY\(#(\d+),#(\d+),([^,]*),([^,]*),([^,]*),([^,]*),([^,]*),(\d+)\);$/.exec(lineOf(bytes, id) ?? '');
  assert(m, `#${id} is een owner history`);
  return { user: Number(m[1]), app: Number(m[2]), changeAction: m[4], lastModifyingApplication: m[7], creationDate: Number(m[8]) };
};
const personNameOf = (bytes: Uint8Array, personAndOrg: number) => {
  const person = Number(/^#\d+=IFCPERSONANDORGANIZATION\(#(\d+),/.exec(lineOf(bytes, personAndOrg) ?? '')?.[1] ?? -1);
  return /^#\d+=IFCPERSON\(\$,'([^']*)'/.exec(lineOf(bytes, person) ?? '')?.[1];
};
const appVersionOf = (bytes: Uint8Array, app: number) => /^#\d+=IFCAPPLICATION\(#\d+,'([^']*)'/.exec(lineOf(bytes, app) ?? '')?.[1];
const taskStepOf = (prepared: { source: { stepIds: Readonly<Record<string, number>> } }, opened: Opened, name: string) =>
  prepared.source.stepIds[`task:${taskId(opened, name)}`]!;
const reopenedAfter = (opened: Opened, prepared: Awaited<ReturnType<typeof save>>) => {
  opened.store.setState(s => { s.ifcSource = castDraft(prepared.source); });
};

await check('OwningApplication naar de bewaarde #5 op 0.1 (regel A en C\'\'): de opslag lukt, #5 blijft 0.1 en de letterlijke tekst blijft letterlijk', async () => {
  const opened = await openInStore(encode(OWNING_BEWAARD_01));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes);
  assert.equal(index.application(index.chunkOf('5'))?.version, '0.1', '#5 is de 0.1-applicatie');
  assert(index.literalText(index.chunkOf('9282')), 'de lezer leest tekst onder #9282 letterlijk');
  const tekst = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!.description;
  opened.store.getState().setProject({ description: 'eigenaar #5 op 0.1' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-owning-5-0.1', 'bron', source.bytes, prepared.bytes);
  for (const id of [5, 9277, 9278, 9279, 9280, 9281, 9282, 109]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(historyFields(prepared.bytes, 9282).app, 5, 'OwningApplication van #9282 blijft #5');
  assert.equal(appVersionOf(prepared.bytes, 5), '0.1', '#5 blijft op 0.1');
  assert.equal(historyFields(prepared.bytes, 9282).creationDate, 1794225600, 'CreationDate van #9282 is die van de bron');
  assert.equal(historyRefOf(prepared.bytes, taskStepOf(prepared, opened, 'Demolish existing extension')), 9282, 'een ongewijzigde taak houdt #9282');
  assert.notEqual(historyRefOf(prepared.bytes, 42), 9282, 'het herschreven werkplan krijgt de verse history');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'eigenaar #5 op 0.1', 'na heropenen staat de bewerking erin');
  assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, tekst, 'de resource-tekst leest identiek terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'eigenaar #5 op 0.1, opnieuw' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [5, 9281, 9282, 109]) assert.equal(lineOf(again.bytes, id), lineOf(source.bytes, id), `#${id} is na de tweede opslag nog byte-gelijk`);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.project.description, 'eigenaar #5 op 0.1, opnieuw', 'de tweede bewerking leest terug');
  assert.equal(reopened2.resources.find(r => r.name === 'Masonry crew')?.description, tekst, 'de tekst is stabiel over twee opslagronden');
});

const PLANNING_01 = LAST_MODIFYING.replace("#9281=IFCAPPLICATION(#9280,'0.2','Open Planner Studio','OPS');",
  "#9281=IFCAPPLICATION(#9280,'0.1','Open Planner Studio','OPS');");

await check('OPS 0.1 als owning én last-modifying (regel A en C\'\'): #9281 blijft 0.1, CreationDate blijft, de tekst leest identiek terug, een nieuwe taak krijgt een verse history', async () => {
  const opened = await openInStore(encode(PLANNING_01));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes);
  assert.equal(index.application(index.chunkOf('9281'))?.version, '0.1', '#9281 is de 0.1-applicatie');
  assert(index.literalText(index.chunkOf('9282')), 'de lezer leest tekst onder #9282 letterlijk');
  const crew = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!;
  assert(crew.description.includes('\\X2\\2014\\X0\\'), 'de resource-omschrijving bevat een letterlijke backslash-reeks');
  const tekst = crew.description;
  opened.store.getState().setProject({ description: 'legacy 0.1 opslag' });
  const nieuw = opened.store.getState().addTask({ name: 'Nieuw \\ werk — 0.2' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-planning-0.1', 'bron', source.bytes, prepared.bytes);
  for (const id of [5, 9277, 9278, 9279, 9280, 9281, 9282, 109]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.equal(appVersionOf(prepared.bytes, 9281), '0.1', '#9281 blijft op 0.1');
  const h = historyFields(prepared.bytes, 9282);
  assert.deepEqual([h.app, h.lastModifyingApplication, h.creationDate], [9281, '#9281', 1794225600], 'beide applicatieslots en CreationDate van #9282 zijn die van de bron');
  const newStep = prepared.source.stepIds[`task:${nieuw}`]!;
  const fresh = historyRefOf(prepared.bytes, newStep);
  assert.notEqual(fresh, 9282, 'de nieuwe taak hangt niet aan de meegevoerde history');
  assert.equal(appVersionOf(prepared.bytes, historyFields(prepared.bytes, fresh).app), '0.2', 'de verse history van de nieuwe taak noemt de huidige applicatie');
  assert(lineOf(prepared.bytes, newStep)!.includes("'Nieuw \\\\ werk \\X2\\2014\\X0\\ 0.2'"), 'de nieuwe taak staat met STEP-escapes onder de verse 0.2-history');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'legacy 0.1 opslag', 'na heropenen staat de bewerking erin');
  assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, tekst, 'de resource-tekst leest identiek terug');
  assert(reopened.tasks.some(t => t.name === 'Nieuw \\ werk — 0.2'), 'de naam van de nieuwe taak leest identiek terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'legacy 0.1 opslag twee' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9281, 9282, 109]) assert.equal(lineOf(again.bytes, id), lineOf(source.bytes, id), `#${id} is na de tweede opslag nog byte-gelijk`);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.project.description, 'legacy 0.1 opslag twee', 'de tweede bewerking leest terug');
  assert.equal(reopened2.resources.find(r => r.name === 'Masonry crew')?.description, tekst, 'de tekst is stabiel over twee opslagronden');
  assert(reopened2.tasks.some(t => t.name === 'Nieuw \\ werk — 0.2'), 'de nieuwe taak is stabiel over twee opslagronden');
});

const legacyRoundTrip = async (label: string, source01: string, edit: (opened: Opened) => void,
  expect: (reopened: Awaited<ReturnType<typeof openForeign>>) => void) => {
  const opened = await openInStore(encode(source01));
  const source = opened.store.getState().ifcSource!;
  const tekst = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!.description;
  edit(opened);
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair(label, 'bron', source.bytes, prepared.bytes);
  for (const id of [9277, 9278, 9279, 9280, 9281, 9282]) {
    assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  }
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  expect(reopened);
  assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, tekst, 'de ongewijzigde resource-tekst leest identiek terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ name: 'Tweede opslag' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9281, 9282]) assert.equal(lineOf(again.bytes, id), lineOf(source.bytes, id), `#${id} is na de tweede opslag nog byte-gelijk`);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.project.name, 'Tweede opslag', 'de tweede bewerking leest terug');
  expect(reopened2);
};

await check('OPS 0.1 (regel C\'): een auteur met een accent slaat op en leest terug', async () => {
  await legacyRoundTrip('oud-dubbel-0.1-auteur-accent', PLANNING_01, o => o.store.getState().setProject({ author: 'José Martin' }),
    r => assert.equal(r.project.author, 'José Martin', 'de auteur met accent leest terug'));
});

await check('OPS 0.1 (regel C\'): een omschrijving met een accent en een omschrijving over twee regels slaan op en lezen terug', async () => {
  for (const description of ['Café renovation', 'Regel een\nRegel twee']) {
    await legacyRoundTrip('oud-dubbel-0.1-omschrijving', PLANNING_01, o => o.store.getState().setProject({ description }),
      r => assert.equal(r.project.description, description, `de omschrijving ${JSON.stringify(description)} leest terug`));
  }
});

await check('OPS 0.1 (regel C\'\'): een resource-omschrijving over twee regels krijgt de verse history, staat geëscapet in de bytes en leest terug', async () => {
  const opened = await openInStore(encode(PLANNING_01));
  const source = opened.store.getState().ifcSource!;
  const crew = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!;
  opened.store.getState().updateResource(crew.id, { description: 'regel een\nregel twee — Café' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  for (const id of [9281, 9282]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  const fresh = historyRefOf(prepared.bytes, 109);
  assert.notEqual(fresh, 9282, 'de herschreven resource krijgt de verse history van de writer');
  assert.equal(appVersionOf(prepared.bytes, historyFields(prepared.bytes, fresh).app), '0.2', 'die verse history noemt de huidige applicatie');
  assert(lineOf(prepared.bytes, 109)!.includes("'regel een\\X2\\000A\\X0\\regel twee \\X2\\2014\\X0\\ Caf\\X2\\00E9\\X0\\'"),
    'de omschrijving staat met STEP-escapes in de bytes, zonder rauwe regelovergang');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, 'regel een\nregel twee — Café', 'beide regels lezen terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.resources.find(r => r.name === 'Masonry crew')?.description, 'regel een\nregel twee — Café', 'stabiel over twee opslagronden');
});

await check('OPS 0.1 (regel C\'): een tekst die op \\S\\ eindigt, heeft geen letterlijke vorm; het stuk blijft op de eigen history en leest terug', async () => {
  const cases: [string, string, (opened: Opened, text: string) => void, (r: Awaited<ReturnType<typeof openForeign>>) => string | undefined, number][] = [
    ['auteur', 'abc\\S\\', (o, author) => o.store.getState().setProject({ author }), r => r.project.author, 183],
    ['resource', 'x\\S\\', (o, description) => {
      const crew = o.store.getState().resources.find(r => r.name === 'Masonry crew')!;
      o.store.getState().updateResource(crew.id, { description });
    }, r => r.resources.find(x => x.name === 'Masonry crew')?.description, 109],
  ];
  for (const [label, want, edit, value, record] of cases) {
    const opened = await openInStore(encode(PLANNING_01));
    const source = opened.store.getState().ifcSource!;
    edit(opened, want);
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    for (const id of [9281, 9282]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `${label}: #${id} is byte-gelijk aan de bron`);
    assert.notEqual(historyRefOf(prepared.bytes, record), 9282, `${label}: #${record} blijft op de eigen history van de writer`);
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    assert.equal(value(await openForeign(prepared.bytes)), want, `${label}: de tekst leest terug`);
    reopenedAfter(opened, prepared);
    opened.store.getState().setProject({ name: 'Tweede opslag' });
    const again = await saveLater(opened, PLUS_30_DAGEN);
    assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
    assert.equal(value(await openForeign(again.bytes)), want, `${label}: stabiel over twee opslagronden`);
  }
});

await check('een omschrijving die op \\S\\ eindigt: opslaan, heropenen en twee keer opnieuw opslaan, met de vastgelegde history #9282 behouden', async () => {
  const cases: [string, string][] = [
    ['OWNING_BEWAARD_01, het bestand lext letterlijk', OWNING_BEWAARD_01],
    ['PLANNING_01', PLANNING_01],
  ];
  for (const [label, bron] of cases) {
    const opened = await openInStore(encode(bron));
    const source = opened.store.getState().ifcSource!;
    const tekst = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!.description;
    opened.store.getState().setProject({ description: 'd\\S\\' });
    let vorige = source.bytes;
    for (const ronde of [1, 2, 3]) {
      if (ronde > 1) opened.store.getState().setProject({ name: `Opslag ${ronde}` });
      const prepared = await saveLater(opened, PLUS_30_DAGEN);
      assert.equal(lineOf(prepared.bytes, 9282), lineOf(source.bytes, 9282), `${label}, opslag ${ronde}: #9282 is byte-gelijk aan de bron`);
      assert.equal(historyRefOf(prepared.bytes, 109), 9282, `${label}, opslag ${ronde}: de resource houdt #9282`);
      assert.notEqual(historyRefOf(prepared.bytes, 42), 9282, `${label}, opslag ${ronde}: het herschreven werkplan krijgt de verse history (regel C'')`);
      assert(lineOf(prepared.bytes, 42)!.includes("'d\\\\S\\\\'"), `${label}, opslag ${ronde}: de omschrijving staat STEP-geëscapet in de bytes`);
      assert.deepEqual(mergeProblems(vorige, prepared.bytes), []);
      const reopened = await openForeign(prepared.bytes);
      assert.equal(reopened.project.description, 'd\\S\\', `${label}, opslag ${ronde}: de omschrijving leest terug`);
      assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, tekst, `${label}, opslag ${ronde}: de resource-tekst leest identiek terug`);
      if (ronde > 1) assert.equal(reopened.project.name, `Opslag ${ronde}`, `${label}, opslag ${ronde}: de bewerking leest terug`);
      reopenedAfter(opened, prepared);
      vorige = prepared.bytes;
    }
  }
});

const HISTORISCHE_NAAM_01 = PLANNING_01
  .replace("#9277=IFCPERSON($,'Contractor',$,$,$,$,$,$);", "#9277=IFCPERSON($,'Historic \\X2\\2014\\X0\\ Contractor',$,$,$,$,$,$);")
  .replace("#9285=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Contractor'),$);", "#9285=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Historic \\X2\\2014\\X0\\ Contractor'),$);");

await check('OPS 0.1 (regel C\'): een historische naam met letterlijke backslashes blijft staan bij een auteurwijziging', async () => {
  const opened = await openInStore(encode(HISTORISCHE_NAAM_01));
  assert.equal(opened.store.getState().project.author, 'Historic \\X2\\2014\\X0\\ Contractor', 'de lezer leest de historische naam letterlijk');
  await legacyRoundTrip('oud-dubbel-0.1-historische-naam', HISTORISCHE_NAAM_01, o => o.store.getState().setProject({ author: 'New contractor' }),
    r => assert.equal(r.project.author, 'New contractor', 'de nieuwe auteur leest terug'));
});

const MODIFIED_ZONDER_LAATSTE_APP = OUD_DUBBEL.replace("#9282=IFCOWNERHISTORY(#9279,#9281,$,.NOCHANGE.,$,$,$,1794225600);",
  "#9282=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794225600,#9279,$,1794225600);");

await check('regel B: een nieuwe taak bij een vastgelegde history krijgt een verse history met de huidige auteur en de schrijfklok', async () => {
  const opened = await openInStore(encode(MODIFIED_ZONDER_LAATSTE_APP));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ author: 'Nieuwe auteur' });
  const nieuw = opened.store.getState().addTask({ name: 'Nieuwe taak na de wijziging' });
  const before = Math.floor((Date.now() + PLUS_30_DAGEN) / 1000);
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-nieuwe-taak', 'bron', source.bytes, prepared.bytes);
  assert.equal(lineOf(prepared.bytes, 9282), '#9282=IFCOWNERHISTORY(#9279,#5,$,.MODIFIED.,1794225600,#9279,$,1794225600);',
    '#9282 is de bron, met alleen de geverifieerde vervanging van het duplicaat door #5');
  for (const id of [9277, 9278, 9279]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  assert.equal(historyRefOf(prepared.bytes, taskStepOf(prepared, opened, 'Demolish existing extension')), 9282, 'een bestaande taak houdt #9282');
  const fresh = historyRefOf(prepared.bytes, prepared.source.stepIds[`task:${nieuw}`]!);
  assert.notEqual(fresh, 9282, 'de nieuwe taak hangt niet aan de meegevoerde history');
  const h = historyFields(prepared.bytes, fresh);
  assert.equal(personNameOf(prepared.bytes, h.user), 'Nieuwe auteur', 'de verse history noemt de huidige auteur');
  assert.equal(h.changeAction, '.NOCHANGE.', 'de verse history legt geen wijziging vast');
  assert(h.creationDate >= before && h.creationDate > 1794225600 + 29 * 86_400, 'CreationDate van de verse history is de schrijfklok');
  assert.equal(h.app, 5, 'de verse history noemt de bewaarde OPS-applicatie #5');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.author, 'Nieuwe auteur', 'na heropenen staat de nieuwe auteur erin');
  assert(reopened.tasks.some(t => t.name === 'Nieuwe taak na de wijziging'), 'na heropenen staat de nieuwe taak erin');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(opened, 2 * PLUS_30_DAGEN);
  assert.equal(lineOf(again.bytes, 9282), lineOf(prepared.bytes, 9282), '#9282 is na de tweede opslag ongewijzigd');
  const fresh2 = historyRefOf(again.bytes, again.source.stepIds[`task:${nieuw}`]!);
  assert.notEqual(fresh2, 9282, 'ook na de tweede opslag hangt de nieuwe taak niet aan #9282');
  assert.equal(personNameOf(again.bytes, historyFields(again.bytes, fresh2).user), 'Nieuwe auteur', 'de history van de nieuwe taak noemt nog de huidige auteur');
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  const reopened2 = await openForeign(again.bytes);
  assert.equal(reopened2.project.description, 'tweede opslag', 'de tweede bewerking leest terug');
  assert.equal(reopened2.project.author, 'Nieuwe auteur', 'de auteur blijft na de tweede opslag');
});

const SHOWCASE_VASTGELEGD = withLines(text('public/examples/showcase-verbouwing-eengezinswoning.ifc')
  .replace('#6=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793014266);', '#6=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793014266,#3,#5,1793014266);'), [
  "#90001=IFCORGANIZATION($,'Arch',$,$,$);", "#90002=IFCAPPLICATION(#90001,'1','Revit','RVT');",
  "#90003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#90004=IFCPERSONANDORGANIZATION(#90003,#90001,$);',
  '#90005=IFCOWNERHISTORY(#90004,#90002,$,.ADDED.,$,$,$,1);', "#90006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#90005,'Wand',$,$,$,$,$,$);",
]);

for (const [veld, waarde] of [['author', 'Nieuwe auteur'], ['company', 'Nieuw bedrijf BV']] as const) {
  await check(`regel D: ${veld} wijzigen als de merge het IfcProject zelf schrijft en een vastgelegde history meevoert`, async () => {
    const opened = await openInStore(encode(SHOWCASE_VASTGELEGD));
    const source = opened.store.getState().ifcSource!;
    const index = scanForeignStep(source.bytes), cls = classify(index);
    assert.equal(cls.classes[index.chunkOf('13')], 1, 'het IfcProject is P');
    assert.equal(cls.classes[index.chunkOf('6')], 1, 'de vastgelegde history #6 is P');
    opened.store.getState().setProject({ [veld]: waarde });
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    writeIfcPair(`showcase-vastgelegd-${veld}`, 'bron', source.bytes, prepared.bytes);
    for (const id of [1, 2, 3, 4, 5, 6]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
    assert.equal(historyRefOf(prepared.bytes, 13), 6, 'het IfcProject houdt zijn vastgelegde history #6 (regel C\'\'\')');
    assert.equal(historyRefOf(prepared.bytes, 42), 6, 'het werkplan ook');
    const zonderWand = encode(decode(prepared.bytes).replace(/^#90006=IFCWALL\(.*\n/m, ''));
    const off = await openInStore(zonderWand, 'bron.ifc', { ifcForeignContent: false });
    assert.equal(off.store.getState().project[veld], waarde, 'met de flag uit (zonder de wand, die het openen blokkeert) leest de nieuwe waarde terug uit de projectinstellingen');
    assert.equal(historyRefOf(prepared.bytes, taskStepOf(prepared, opened, 'Demolish existing extension')), 6, 'een ongewijzigde taak houdt #6');
    assert.match(decode(prepared.bytes), new RegExp(`IFCPROPERTYSINGLEVALUE\\('${veld === 'author' ? 'Author' : 'Organization'}',\\$,IFCTEXT\\('${waarde}'\\),\\$\\)`),
      'de projectinstellingen dragen de nieuwe waarde');
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    const reopened = await openForeign(prepared.bytes);
    assert.equal(reopened.project[veld], waarde, 'na heropenen staat de nieuwe waarde erin');
    reopenedAfter(opened, prepared);
    opened.store.getState().setProject({ description: 'tweede opslag' });
    const again = await saveLater(opened, PLUS_30_DAGEN);
    for (const id of [1, 2, 3, 6]) assert.equal(lineOf(again.bytes, id), lineOf(source.bytes, id), `#${id} is na de tweede opslag nog byte-gelijk`);
    assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
    const reopened2 = await openForeign(again.bytes);
    assert.equal(reopened2.project[veld], waarde, 'de nieuwe waarde blijft na de tweede opslag');
    assert.equal(reopened2.project.description, 'tweede opslag', 'de tweede bewerking leest terug');
  });
}

const lineBreakFree = (bytes: Uint8Array) => decode(bytes).split('\n').every(line => line === '' || /^(#\d+=.*\);|[A-Z_]+[;(].*|ENDSEC;|END-ISO-10303-21;|ISO-10303-21;|DATA;|HEADER;|\/\*.*\*\/)$/.test(line)) && !decode(bytes).includes('\t');

await check('regel C\'\': een omschrijving over twee regels met een TAB in het 0.1-bestand staat geëscapet in de bytes en leest terug', async () => {
  const opened = await openInStore(encode(PLANNING_01));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().setProject({ description: 'Regel een\nRegel\ttwee' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('oud-dubbel-0.1-lf-tab', 'bron', source.bytes, prepared.bytes);
  assert(lineOf(prepared.bytes, 42)!.includes("'Regel een\\X2\\000A\\X0\\Regel\\X2\\0009\\X0\\twee'"), 'het werkplan draagt de omschrijving met STEP-escapes');
  assert(decode(prepared.bytes).includes("IFCPROPERTYSINGLEVALUE('ProjectDescription',$,IFCTEXT('Regel een\\X2\\000A\\X0\\Regel\\X2\\0009\\X0\\twee'),$);"),
    'de projectinstellingen ook');
  assert(lineBreakFree(prepared.bytes), 'geen rauwe regelovergang of TAB binnen een record');
  const fresh = historyRefOf(prepared.bytes, 42);
  assert.notEqual(fresh, 9282, 'het herschreven werkplan krijgt de verse history');
  assert.equal(appVersionOf(prepared.bytes, historyFields(prepared.bytes, fresh).app), '0.2', 'die verse history noemt de huidige applicatie');
  for (const id of [9281, 9282]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id), `#${id} is byte-gelijk aan de bron`);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.project.description, 'Regel een\nRegel\ttwee', 'de omschrijving leest terug');
});

const SHOWCASE_EXTERNE_PSET = withLines(text('public/examples/showcase-verbouwing-eengezinswoning.ifc')
  .replace('#6=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793014266);', '#6=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793014266,#3,#5,1793014266);'), [
  "#90001=IFCORGANIZATION($,'Arch',$,$,$);", "#90002=IFCAPPLICATION(#90001,'1','Revit','RVT');",
  "#90003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#90004=IFCPERSONANDORGANIZATION(#90003,#90001,$);',
  '#90005=IFCOWNERHISTORY(#90004,#90002,$,.ADDED.,$,$,$,1);',
  "#90007=IFCPROPERTYSINGLEVALUE('Notitie',$,IFCTEXT('extern'),$);",
  "#90008=IFCPROPERTYSET('1kq9VpZ8f4XxE3v$wQ2Lm0',#90005,'Pset_Extern',$,(#90007));",
  "#90009=IFCRELDEFINESBYPROPERTIES('2kq9VpZ8f4XxE3v$wQ2Lm1',#90005,$,$,(#13),#90008);",
]);
const projectFields = (project: { author: string; company: string; name: string; description: string }) =>
  [project.author, project.company, project.name, project.description];

await check('regel C\'\': showcase met een externe pset en een gewijzigde #6, Opslaan als met de flag aan, heropenen met de flag uit: de bewerkingen blijven', async () => {
  const edits: [string, Partial<{ author: string; company: string; name: string; description: string }>][] = [
    ['auteur', { author: 'Nieuwe auteur' }], ['bedrijf', { company: 'Nieuw bedrijf BV' }],
    ['auteur en bedrijf', { author: 'Nieuwe auteur', company: 'Nieuw bedrijf BV' }], ['naam en omschrijving', { name: 'Nieuwe naam', description: 'Nieuwe omschrijving' }],
  ];
  for (const [label, edit] of edits) {
    const opened = await openInStore(encode(SHOWCASE_EXTERNE_PSET));
    const source = opened.store.getState().ifcSource!;
    const index = scanForeignStep(source.bytes), cls = classify(index);
    assert.equal(cls.classes[index.chunkOf('13')], 2, `${label}: het IfcProject is C (de externe pset wijst ernaar)`);
    opened.store.getState().setProject(edit);
    const want = projectFields(opened.store.getState().project);
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    writeIfcPair(`showcase-externe-pset-${label.replace(/ /g, '-')}`, 'bron', source.bytes, prepared.bytes);
    assert.equal(lineOf(prepared.bytes, 6), lineOf(source.bytes, 6), `${label}: #6 is byte-gelijk aan de bron`);
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    const on = await openInStore(prepared.bytes);
    assert.deepEqual(projectFields(on.store.getState().project), want, `${label}: met de flag aan leest alles terug`);
    const off = await openInStore(prepared.bytes, 'bron.ifc', { ifcForeignContent: false });
    assert.deepEqual(projectFields(off.store.getState().project), want, `${label}: met de flag uit leest alles terug`);
    reopenedAfter(opened, prepared);
    opened.store.getState().setProject({ description: `${label}: tweede opslag` });
    const want2 = projectFields(opened.store.getState().project);
    const again = await saveLater(opened, PLUS_30_DAGEN);
    assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
    const off2 = await openInStore(again.bytes, 'bron.ifc', { ifcForeignContent: false });
    assert.deepEqual(projectFields(off2.store.getState().project), want2, `${label}: na een tweede opslag leest alles terug met de flag uit`);
  }
});

await check('punt 3 van ronde 6: twee keer Opslaan als na een bewerking, met een 0.1- en een 0.2-history zonder LastModifyingApplication', async () => {
  for (const [label, bron] of [['0.1 (OWNING_BEWAARD_01)', OWNING_BEWAARD_01], ['0.2, MODIFIED zonder LastModifyingApplication', MODIFIED_ZONDER_LAATSTE_APP]] as const) {
    let bytes: Uint8Array = encode(bron);
    const original = lineOf(bytes, 9282);
    for (const ronde of [1, 2, 3]) {
      const opened = await openInStore(bytes);
      opened.store.getState().setProject({ description: `Opslaan als ${ronde}`, author: `Auteur ${ronde}` });
      const prepared = await saveLater(opened, PLUS_30_DAGEN);
      assert.deepEqual(mergeProblems(bytes, prepared.bytes), [], `${label}, ronde ${ronde}: de merge keurt de uitvoer goed`);
      if (bron === OWNING_BEWAARD_01) assert.notEqual(historyRefOf(prepared.bytes, 42), 9282, `${label}, ronde ${ronde}: het bewerkte werkplan verlaat de 0.1-history`);
      else assert.equal(historyRefOf(prepared.bytes, 42), 9282, `${label}, ronde ${ronde}: het bewerkte werkplan houdt de 0.2-history`);
      if (bron === OWNING_BEWAARD_01) assert.equal(lineOf(prepared.bytes, 9282), original, `${label}, ronde ${ronde}: #9282 is byte-gelijk aan de bron`);
      else assert.match(lineOf(prepared.bytes, 9282)!, /^#9282=IFCOWNERHISTORY\(#9279,#5,\$,\.MODIFIED\.,1794225600,#9279,\$,1794225600\);$/, `${label}, ronde ${ronde}: #9282 houdt haar velden`);
      const reopened = await openForeign(prepared.bytes);
      assert.deepEqual([reopened.project.description, reopened.project.author], [`Opslaan als ${ronde}`, `Auteur ${ronde}`], `${label}, ronde ${ronde}: leest terug`);
      bytes = prepared.bytes;
    }
  }
});

const TWEE_EXTRA = ["#9300=IFCPERSON($,'Tweede planner',$,$,$,$,$,$);", "#9301=IFCORGANIZATION($,'Ander bureau',$,$,$);",
  '#9302=IFCPERSONANDORGANIZATION(#9300,#9301,$);', '#9303=IFCOWNERHISTORY(#9302,#9281,$,.MODIFIED.,1794400000,#9302,#9281,1794400000);',
  '#9304=IFCOWNERHISTORY(#9279,#9281,$,.MODIFIED.,1794500000,#9279,#9281,1794500000);'];
const repoint = (content: string, id: number, history: number) => content.replace(new RegExp(`^(#${id}=IFC\\w+\\('[^']*',)#9282,`, 'm'), `$1#${history},`);
const TWEE_A = repoint(repoint(withLines(LAST_MODIFYING, TWEE_EXTRA), 109, 9303), 63, 9303);
const TWEE_B = repoint(repoint(repoint(withLines(OUD_DUBBEL, TWEE_EXTRA), 109, 9303), 63, 9303), 65, 9304);

await check('twee of meer vastgelegde 0.2-histories: elk blijft byte-gelijk en vindbaar over drie opslagen, bewerkte stukken houden hun history', async () => {
  assert.match(TWEE_A, /^#109=IFC\w+\('[^']*',#9303,/m);
  assert.match(TWEE_B, /^#65=IFC\w+\('[^']*',#9304,/m);
  const edits: [string, (opened: Opened) => void, readonly number[]][] = [
    ['omschrijving', o => o.store.getState().setProject({ description: 'twee histories' }), [63, 109]],
    ['taak #63 en resource #109', o => {
      const s = o.store.getState();
      s.updateTask(taskId(o, 'Build masonry walls'), { name: 'Build masonry walls — fase 2' });
      s.updateResource(s.resources.find(r => r.name === 'Masonry crew')!.id, { description: 'nieuwe\nploeg' });
    }, [63, 109]],
  ];
  for (const [bronLabel, bron, histories] of [['TWEE_A', TWEE_A, [9282, 9303]], ['TWEE_B', TWEE_B, [9303, 9304]]] as const) {
    for (const [label, edit, staysOn9303] of edits) {
      const opened = await openInStore(encode(bron));
      const source = opened.store.getState().ifcSource!;
      edit(opened);
      let vorige = source.bytes;
      for (const ronde of [1, 2, 3]) {
        if (ronde > 1) opened.store.getState().setProject({ name: `Opslag ${ronde}` });
        const want = JSON.stringify(opened.store.getState().project.description) + JSON.stringify(opened.store.getState().resources.find(r => r.name === 'Masonry crew')?.description)
          + JSON.stringify(opened.store.getState().tasks.map(t => t.name).sort());
        const prepared = await saveLater(opened, PLUS_30_DAGEN);
        const tag = `${bronLabel}, ${label}, opslag ${ronde}`;
        assert.deepEqual(mergeProblems(vorige, prepared.bytes), [], `${tag}: de merge keurt de uitvoer goed`);
        for (const h of histories) {
          const line = lineOf(prepared.bytes, h);
          const used = new RegExp(`^#\\d+=IFC\\w+\\('[^']*',#${h},`, 'm').test(decode(prepared.bytes));
          assert.equal(line !== undefined, used, `${tag}: #${h} staat er precies zolang er een stuk aan hangt`);
          if (line === undefined) continue;
          assert.equal(line, lineOf(source.bytes, h), `${tag}: #${h} is byte-gelijk aan de bron`);
          const user = historyFields(source.bytes, h).user;
          assert.equal(lineOf(prepared.bytes, user), lineOf(source.bytes, user), `${tag}: de persoon van #${h} ook`);
        }
        for (const id of staysOn9303) assert.equal(historyRefOf(prepared.bytes, id), 9303, `${tag}: #${id} houdt #9303`);
        const reopened = await openForeign(prepared.bytes);
        const got = JSON.stringify(reopened.project.description) + JSON.stringify(reopened.resources.find(r => r.name === 'Masonry crew')?.description)
          + JSON.stringify(reopened.tasks.map(t => t.name).sort());
        assert.equal(got, want, `${tag}: leest gelijk terug`);
        reopenedAfter(opened, prepared);
        vorige = prepared.bytes;
      }
    }
  }
});

await check('een eigen 0.1-bestand met een latere OPS-applicatie: Opslaan met de flag aan, heropenen met de flag uit leest gelijk', async () => {
  for (const rel of TRIAS_FILES) {
    const bare = bareBytes(root, rel);
    const opened = await openInStore(bare);
    if (!opened.store.getState().ifcSource) continue;
    opened.store.getState().setProject({ description: 'Café — test', author: 'José' });
    const want = [opened.store.getState().project.description, opened.store.getState().project.author];
    const prepared = await prepareIfcWrite(cloneDomain(opened.snapshot(opened.store)), opened.store.getState().ifcSource!);
    const off = await openInStore(prepared.bytes, 'bron.ifc', { ifcForeignContent: false });
    assert.deepEqual([off.store.getState().project.description, off.store.getState().project.author], want, `${rel}: met de flag uit leest de bewerking terug`);
    const on = await openInStore(prepared.bytes);
    assert.deepEqual([on.store.getState().project.description, on.store.getState().project.author], want, `${rel}: met de flag aan ook`);
  }
});

const RENAME_EIGEN_HISTORY = text(RENAME_FIXTURE);

await check('ronde 7, punt 1: een taak met een eigen vastgelegde history hernoemen houdt #6, ook na heropenen en opnieuw opslaan', async () => {
  assert.equal((RENAME_EIGEN_HISTORY.match(/^#\d+=IFC\w+\('[^']*',#6,/gm) ?? []).length, 1, 'alleen #63 hangt aan #6');
  const opened = await openInStore(encode(RENAME_EIGEN_HISTORY));
  const source = opened.store.getState().ifcSource!;
  const id = taskId(opened, 'Build masonry walls');
  opened.store.getState().updateTask(id, { name: 'Build masonry walls — hernoemd' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde7-eigen-history-hernoemd', 'bron', source.bytes, prepared.bytes);
  for (const k of [1, 2, 3, 4, 5, 6]) assert.equal(lineOf(prepared.bytes, k), lineOf(source.bytes, k), `#${k} is byte-gelijk aan de bron`);
  assert.equal(historyRefOf(prepared.bytes, 63), 6, 'de hernoemde taak houdt haar vastgelegde history #6');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  for (const foreign of [true, false]) {
    const reopened = await openInStore(prepared.bytes, 'bron.ifc', { ifcForeignContent: foreign });
    assert.equal(reopened.store.getState().tasks.find(t => t.id === id)?.name, 'Build masonry walls — hernoemd', `flag ${foreign ? 'aan' : 'uit'}: de nieuwe naam leest terug`);
  }
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(lineOf(again.bytes, 6), lineOf(source.bytes, 6), '#6 is na de tweede opslag nog byte-gelijk');
  assert.equal(historyRefOf(again.bytes, 63), 6, 'en de taak hangt er nog aan');
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
});

await check('ronde 7, punt 2: een ander #-getal in een resource-omschrijving over twee regels verlaat de 0.1-history en staat geëscapet in de bytes', async () => {
  const bron = PLANNING_01.replace(/^(#109=IFCCREWRESOURCE\('[^']*',#9282,'Masonry crew',)'[^']*'/m, "$1'Crew #123450\nsecond line'");
  const opened = await openInStore(encode(bron));
  const source = opened.store.getState().ifcSource!;
  const crew = opened.store.getState().resources.find(r => r.name === 'Masonry crew')!;
  assert.equal(crew.description, 'Crew #123450\nsecond line', 'de 0.1-tekst leest letterlijk, met de regelovergang');
  opened.store.getState().updateResource(crew.id, { description: 'Crew #123451\nsecond line' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde7-hekje-getal', 'bron', source.bytes, prepared.bytes);
  const fresh = historyRefOf(prepared.bytes, 109);
  assert.notEqual(fresh, 9282, 'de bewerkte resource verlaat de 0.1-history #9282');
  assert.equal(appVersionOf(prepared.bytes, historyFields(prepared.bytes, fresh).app), '0.2', 'en hangt aan de verse 0.2-history');
  assert(lineOf(prepared.bytes, 109)!.includes("'Crew #123451\\X2\\000A\\X0\\second line'"), 'de omschrijving staat met STEP-escapes in de bytes');
  assert(lineBreakFree(prepared.bytes), 'geen rauwe regelovergang binnen een record');
  for (const k of [9281, 9282]) assert.equal(lineOf(prepared.bytes, k), lineOf(source.bytes, k), `#${k} is byte-gelijk aan de bron`);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.resources.find(r => r.name === 'Masonry crew')?.description, 'Crew #123451\nsecond line', 'de bewerking leest terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  assert.equal((await openForeign(again.bytes)).resources.find(r => r.name === 'Masonry crew')?.description, 'Crew #123451\nsecond line', 'stabiel na de tweede opslag');
});

await check('ronde 7, punt 3: een ongewijzigde 0.1-naam met \\S\\ op een ander stuk houdt een opslag van de projectomschrijving niet tegen', async () => {
  const bron = PLANNING_01.replace(/^(#63=IFCTASK\('[^']*',#9282,)'Build masonry walls'/m, "$1'Cable \\S\\'");
  const opened = await openInStore(encode(bron));
  const source = opened.store.getState().ifcSource!;
  const id = taskId(opened, 'Cable \\S\\');
  opened.store.getState().setProject({ description: 'alleen de omschrijving' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde7-letterlijke-S', 'bron', source.bytes, prepared.bytes);
  assert.equal(lineOf(prepared.bytes, 63), lineOf(source.bytes, 63), 'de ongewijzigde taak #63 houdt haar bytes en #9282');
  for (const k of [9281, 9282]) assert.equal(lineOf(prepared.bytes, k), lineOf(source.bytes, k), `#${k} is byte-gelijk aan de bron`);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.deepEqual([reopened.project.description, reopened.tasks.find(t => t.id === id)?.name], ['alleen de omschrijving', 'Cable \\S\\'], 'naam en omschrijving lezen terug');
  reopenedAfter(opened, prepared);
  opened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(lineOf(again.bytes, 63), lineOf(source.bytes, 63), 'ook na de tweede opslag');
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
});

const TAAK_INSTELLINGEN = ["#90020=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Taak auteur'),$);",
  "#90021=IFCPROPERTYSINGLEVALUE('Organization',$,IFCTEXT('Taak bedrijf'),$);",
  "#90022=IFCPROPERTYSET('3kq9VpZ8f4XxE3v$wQ2Lm2',#6,'OPS_ProjectSettings',$,(#90020,#90021));",
  "#90023=IFCRELDEFINESBYPROPERTIES('4kq9VpZ8f4XxE3v$wQ2Lm3',#6,$,$,(#63),#90022);"];

await check('ronde 7, punt 4: OPS_ProjectSettings aan een taak is geen auteur of bedrijf van het project, na gewoon opslaan en na een merge', async () => {
  const party = (o: Opened) => [o.store.getState().project.author, o.store.getState().project.company];
  const want = ['Contractor', 'Van Dijk Construction BV'];
  const gewoon = withLines(text('public/examples/showcase-verbouwing-eengezinswoning.ifc'), TAAK_INSTELLINGEN);
  for (const foreign of [false, true]) {
    assert.deepEqual(party(await openInStore(encode(gewoon), 'bron.ifc', { ifcForeignContent: foreign })), want, `openen met de flag ${foreign ? 'aan' : 'uit'}`);
  }
  const off = await openInStore(encode(gewoon), 'bron.ifc', { ifcForeignContent: false });
  off.store.getState().setProject({ description: 'gewone opslag' });
  const plain = encode(writeIFC(cloneDomain(off.snapshot(off.store))));
  const plainOff = await openInStore(plain, 'bron.ifc', { ifcForeignContent: false });
  assert.deepEqual([...party(plainOff), plainOff.store.getState().project.description], [...want, 'gewone opslag'], 'gewoon opslaan en heropenen met de flag uit');
  for (const [label, edit, expected] of [
    ['omschrijving', { description: 'merge' }, want],
    ['auteur', { author: 'Nieuwe auteur' }, ['Nieuwe auteur', 'Van Dijk Construction BV']],
  ] as const) {
    const opened = await openInStore(encode(SHOWCASE_EXTERNE_PSET));
    const source = opened.store.getState().ifcSource!;
    opened.store.getState().setProject(edit);
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    for (const foreign of [false, true]) {
      assert.deepEqual(party(await openInStore(prepared.bytes, 'bron.ifc', { ifcForeignContent: foreign })), expected,
        `${label}: de merge heropend met de flag ${foreign ? 'aan' : 'uit'}`);
    }
  }
});

const DRIE_01 = repoint(repoint(withLines(PLANNING_01, TWEE_EXTRA), 63, 9303), 65, 9304);
const twinArgs = (bytes: Uint8Array, id: number) => /^#\d+=IFCOWNERHISTORY\((.*)\);$/.exec(lineOf(bytes, id) ?? '')?.[1].split(',');

const DRIE_PSET = withLines(text(RENAME_FIXTURE).replace("#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');", "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');")
  .replace(/^(#65=IFCTASK\('[^']*',)#90010,/m, '$1#90053,').replace(/^(#109=IFCCREWRESOURCE\('[^']*',)#90010,/m, '$1#90054,'), [
  "#90050=IFCPERSON($,'Tweede planner',$,$,$,$,$,$);", "#90051=IFCORGANIZATION($,'Ander bureau',$,$,$);", '#90052=IFCPERSONANDORGANIZATION(#90050,#90051,$);',
  '#90053=IFCOWNERHISTORY(#90052,#5,$,.MODIFIED.,1793200000,#90052,#5,1793200000);',
  '#90054=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793300000,#3,#5,1793300000);']);

for (const [label, bron, recorded, kept, flagOff] of [
  ['modelbestand', DRIE_01, new Map([[63, 9303], [65, 9304], [109, 9282]]), [9281, 9282, 9300, 9301, 9302, 9303, 9304], false],
  ['planningsbestand, ook met de flag uit', DRIE_PSET, new Map([[63, 6], [65, 90053], [109, 90054]]), [1, 2, 3, 5, 6, 90050, 90051, 90052, 90053, 90054], true],
] as const) {
  await check(`ronde 8, punt 1 (${label}): drie stukken op drie verschillende 0.1-histories krijgen elk een eigen verse 0.2-history met de velden van hun eigen history`, async () => {
    for (const [record, history] of recorded) assert.equal(historyRefOf(encode(bron), record), history, `in de bron hangt #${record} aan #${history}`);
    const opened = await openInStore(encode(bron));
    const source = opened.store.getState().ifcSource!;
    const s = opened.store.getState();
    s.updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls B' });
    s.updateTask(taskId(opened, 'Install roof structure'), { name: 'Install roof structure B' });
    s.updateResource(s.resources.find(r => r.name === 'Masonry crew')!.id, { description: 'Crew #123451\nsecond line' });
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    writeIfcPair(`ronde8-drie-histories-${flagOff ? 'pset' : 'model'}`, 'bron', source.bytes, prepared.bytes);
    const twins = new Map<number, number>();
    for (const [record, history] of recorded) {
      const twin = historyRefOf(prepared.bytes, record);
      assert(![...recorded.values()].includes(twin), `#${record} verlaat de 0.1-history #${history}`);
      const mine = twinArgs(prepared.bytes, twin)!, theirs = twinArgs(source.bytes, history)!;
      assert.deepEqual(mine.filter((_, k) => k !== 1), theirs.filter((_, k) => k !== 1),
        `de verse history #${twin} van #${record} draagt alle velden van #${history} behalve de eigenaar-applicatie`);
      assert.equal(appVersionOf(prepared.bytes, Number(mine[1].slice(1))), '0.2', `#${twin} noemt als eigenaar de 0.2-applicatie`);
      twins.set(record, twin);
    }
    assert.equal(new Set(twins.values()).size, 3, 'drie verschillende bron-histories geven drie verschillende verse histories');
    assert.equal(personNameOf(prepared.bytes, historyFields(prepared.bytes, twins.get(flagOff ? 65 : 63)!).user), 'Tweede planner',
      'de verse history van het stuk van de tweede planner noemt nog de tweede planner');
    for (const k of kept) assert.equal(lineOf(prepared.bytes, k), lineOf(source.bytes, k), `#${k} is byte-gelijk aan de bron`);
    assert(lineBreakFree(prepared.bytes), 'geen rauwe regelovergang binnen een record');
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    const read = async (bytes: Uint8Array, foreign: boolean) => {
      const r = (await openInStore(bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
      return [r.tasks.some(x => x.name === 'Build masonry walls B'), r.tasks.some(x => x.name === 'Install roof structure B'),
        r.resources.find(x => x.name === 'Masonry crew')?.description];
    };
    const want = [true, true, 'Crew #123451\nsecond line'];
    for (const foreign of flagOff ? [true, false] : [true]) assert.deepEqual(await read(prepared.bytes, foreign), want, `na heropenen met de flag ${foreign ? 'aan' : 'uit'} leest alles terug`);
    const reopened = await openInStore(prepared.bytes);
    reopened.store.getState().setProject({ description: 'tweede opslag' });
    const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
    assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
    for (const [record, twin] of twins) {
      assert.equal(historyRefOf(again.bytes, record), twin, `#${record} houdt na heropenen en opnieuw opslaan zijn eigen history #${twin}`);
      assert.equal(lineOf(again.bytes, twin), lineOf(prepared.bytes, twin), `#${twin} is na de tweede opslag byte-gelijk`);
    }
    for (const k of kept) assert.equal(lineOf(again.bytes, k), lineOf(source.bytes, k), `#${k} staat na de tweede opslag nog byte-gelijk`);
    for (const foreign of flagOff ? [true, false] : [true]) assert.deepEqual(await read(again.bytes, foreign), want, `na de tweede opslag met de flag ${foreign ? 'aan' : 'uit'} stabiel`);
    assert.equal((await openInStore(again.bytes)).store.getState().project.description, 'tweede opslag', 'de tweede bewerking leest terug');
  });
}

const REVIT_HISTORY = withLines(text(RENAME_FIXTURE).replace("#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');", "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');")
  .replace('#6=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793100000,#3,#5,1793014266);', '#6=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793100000,#3,#90071,1793014266);')
  .replace(/^(#65=IFCTASK\('[^']*',)#90010,/m, '$1#90072,'), [
  "#90070=IFCORGANIZATION($,'Autodesk',$,$,$);", "#90071=IFCAPPLICATION(#90070,'2026','Revit','REVIT');",
  '#90072=IFCOWNERHISTORY(#3,#90073,$,.MODIFIED.,1793100000,#3,#90073,1793014266);',
  "#90073=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');"]);

await check('ronde 9, punt 1: de verse history volgt de eigen bron-history, ook naast een moderne history met dezelfde gebruiker, actie en datums', async () => {
  assert.equal(historyRefOf(encode(REVIT_HISTORY), 63), 6, 'in de bron hangt #63 aan #6');
  assert.equal(historyRefOf(encode(REVIT_HISTORY), 65), 90072, 'in de bron hangt #65 aan #90072');
  const opened = await openInStore(encode(REVIT_HISTORY));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls R' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde9-revit-history', 'bron', source.bytes, prepared.bytes);
  const twin = historyRefOf(prepared.bytes, 63);
  assert(![6, 90072].includes(twin), `#63 krijgt een eigen verse history, niet #6 of de moderne #90072 (kreeg #${twin})`);
  const mine = twinArgs(prepared.bytes, twin)!, theirs = twinArgs(source.bytes, 6)!;
  assert.deepEqual(mine.filter((_, k) => k !== 1), theirs.filter((_, k) => k !== 1), `#${twin} draagt alle velden van #6 behalve de eigenaar-applicatie`);
  assert.equal(mine[6], '#90071', 'de laatst wijzigende applicatie (Revit) blijft staan');
  assert.equal(appVersionOf(prepared.bytes, Number(mine[1].slice(1))), '0.2', `#${twin} noemt als eigenaar de 0.2-applicatie`);
  assert.equal(historyRefOf(prepared.bytes, 65), 90072, '#65 blijft aan zijn eigen moderne history');
  for (const k of [6, 90071, 90072]) assert.equal(lineOf(prepared.bytes, k), lineOf(source.bytes, k), `#${k} is byte-gelijk aan de bron`);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  for (const foreign of [true, false]) {
    const r = (await openInStore(prepared.bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
    assert(r.tasks.some(x => x.name === 'Build masonry walls R'), `na heropenen met de flag ${foreign ? 'aan' : 'uit'} leest de nieuwe naam terug`);
  }
  const reopened = await openInStore(prepared.bytes);
  reopened.store.getState().updateTask(taskId(reopened, 'Install roof structure'), { name: 'Install roof structure R' });
  const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  assert.equal(historyRefOf(again.bytes, 63), twin, `#63 houdt na de tweede opslag zijn verse history #${twin}`);
  assert.equal(lineOf(again.bytes, twin), lineOf(prepared.bytes, twin), `#${twin} is na de tweede opslag byte-gelijk`);
  assert.notEqual(historyRefOf(again.bytes, 65), twin, '#65 komt niet op de verse history van #6');
  for (const foreign of [true, false]) {
    const r = (await openInStore(again.bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
    assert.deepEqual([r.tasks.some(x => x.name === 'Build masonry walls R'), r.tasks.some(x => x.name === 'Install roof structure R')], [true, true],
      `na de tweede opslag met de flag ${foreign ? 'aan' : 'uit'} lezen beide namen terug`);
  }
});

const ruimeHistory = (content: string) => content.replace(/^#6=IFCOWNERHISTORY\((.*)\);$/m, (_, args: string) => `#6 = IFCOWNERHISTORY ( ${args.split(',').join(' , ')} ) ;`);
const ruimeRegel = (bytes: Uint8Array) => /^#6 = IFCOWNERHISTORY \(.*$/m.exec(decode(bytes))?.[0];

for (const [label, bron, taak] of [
  ['een vastgelegde 0.2-history naast een model', ruimeHistory(SHOWCASE_VASTGELEGD), 'Build masonry walls'],
  ['een 0.1-history waar de taak vanaf gaat', ruimeHistory(text(RENAME_FIXTURE).replace("#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');", "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');")), 'Build masonry walls'],
] as const) {
  await check(`ronde 9, punt 5: witruimte in ${label}: de opslag lukt en #6 blijft byte-gelijk`, async () => {
    assert(ruimeRegel(encode(bron)), 'de bron schrijft #6 met witruimte');
    const opened = await openInStore(encode(bron));
    const source = opened.store.getState().ifcSource!;
    opened.store.getState().updateTask(taskId(opened, taak), { name: `${taak} W` });
    const prepared = await saveLater(opened, PLUS_30_DAGEN);
    writeIfcPair(`ronde9-witruimte-${label.includes('0.1') ? '01' : '02'}`, 'bron', source.bytes, prepared.bytes);
    assert.equal(ruimeRegel(prepared.bytes), ruimeRegel(source.bytes), '#6 staat met de bytes van de bron in de uitvoer');
    assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
    const reopened = await openInStore(prepared.bytes);
    assert(reopened.store.getState().tasks.some(t => t.name === `${taak} W`), 'de nieuwe naam leest terug');
    reopened.store.getState().setProject({ description: 'tweede opslag' });
    const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
    assert.equal(ruimeRegel(again.bytes), ruimeRegel(source.bytes), '#6 blijft na de tweede opslag byte-gelijk');
    assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  });
}

await check('ronde 9, punt 4: een plan van ruim 200.000 regels met een 0.1-history en een model slaat op, en de bewerkte taak krijgt een verse history', async () => {
  const plan = generateBenchmarkProject(10000, { seed: 0x5eed });
  const velden = Array.from({ length: 10 }, (_, k) => ({ id: `veld-${k}`, name: `Veld ${k}`, type: 'text' as const }));
  for (const task of plan.tasks) task.customFields = Object.fromEntries(velden.map((veld, k) => [veld.id, `${task.id}-${k}`]));
  const geschreven = writeIFC({ ...plan, customFieldDefs: velden });
  const history = /^#(\d+)=IFCOWNERHISTORY\((#\d+),(#\d+),\$,\.NOCHANGE\.,\$,\$,\$,(\d+)\);$/m.exec(geschreven)!;
  const bron = withLines(geschreven.replace("'0.2','Open Planner Studio','OPS'", "'0.1','Open Planner Studio','OPS'")
    .replace(history[0], `#${history[1]}=IFCOWNERHISTORY(${history[2]},${history[3]},$,.MODIFIED.,${history[4]},${history[2]},${history[3]},${history[4]});`), [
    "#9000001=IFCORGANIZATION($,'Arch',$,$,$);", "#9000002=IFCAPPLICATION(#9000001,'1','Revit','RVT');",
    "#9000003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#9000004=IFCPERSONANDORGANIZATION(#9000003,#9000001,$);',
    '#9000005=IFCOWNERHISTORY(#9000004,#9000002,$,.ADDED.,$,$,$,1);', "#9000006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#9000005,'Wand',$,$,$,$,$,$);"]);
  assert(bron.split('\n').length > 200_000, `de bron heeft ${bron.split('\n').length} regels`);
  const opened = await openInStore(encode(bron));
  const taak = opened.store.getState().tasks.find(t => t.childIds.length === 0)!;
  const naam = `${taak.name} groot ${taak.id}`;
  opened.store.getState().updateTask(taak.id, { name: naam });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  const stap = prepared.source.stepIds[`task:${taak.id}`]!;
  const twin = historyRefOf(prepared.bytes, stap);
  assert.notEqual(twin, Number(history[1]), 'de bewerkte taak verlaat de 0.1-history');
  assert.equal(appVersionOf(prepared.bytes, Number(twinArgs(prepared.bytes, twin)![1].slice(1))), '0.2', 'haar verse history noemt de 0.2-applicatie');
  assert.equal(lineOf(prepared.bytes, Number(history[1])), lineOf(encode(bron), Number(history[1])), 'de vastgelegde history blijft byte-gelijk');
  const terug = await openInStore(prepared.bytes);
  assert(terug.store.getState().tasks.some(t => t.name === naam), 'de nieuwe naam leest terug');
});

const VILLA = text('tests/planning/fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc');
const VILLA_TAAK = "#42=IFCTASK('I5nDRRZHxbD9DTFVHdijYD',#6,'Bouwplaats inrichten','$'";
const HEKKEN = 'Hekken \\X2\\2014\\X0\\ poort';
const villaMet = (history: string, extra: readonly string[]) => withLines(VILLA.replace(VILLA_TAAK,
  `#42=IFCTASK('I5nDRRZHxbD9DTFVHdijYD',${history},'Bouwplaats inrichten','Hekken \\X2\\2014\\X0\\ poort'`), extra);
const VILLA_REVIT = villaMet('#9003', ["#9001=IFCORGANIZATION($,'Autodesk',$,$,$);", "#9002=IFCAPPLICATION(#9001,'2026','Revit','REVIT');",
  '#9003=IFCOWNERHISTORY(#3,#9002,$,.ADDED.,$,$,$,1);']);
const VILLA_ZONDER = villaMet('$', ["#9001=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');"]);
const hekkenVan = (o: Opened) => o.store.getState().tasks.find(t => t.name === 'Bouwplaats inrichten')?.description;
const saveAs = async (o: Opened, ms: number) => (o.store.getState().ifcSource
  ? (await saveLater(o, ms)).bytes : encode(writeIFC(cloneDomain(o.snapshot(o.store)))));

for (const [label, bron, omschrijving] of [['een Revit-history op #42', VILLA_REVIT, 'Hekken — poort'], ['#42 zonder history en een losse 0.2-applicatie', VILLA_ZONDER, HEKKEN]] as const) {
  for (const foreign of [false, true]) {
    await check(`ronde 10, punt ${label.startsWith('een Revit') ? 1 : 2}: v2026.7.7 met ${label}, flag ${foreign ? 'aan' : 'uit'}: Opslaan als en heropenen houden de ${omschrijving === HEKKEN ? 'letterlijke' : 'standaard gecodeerde'} omschrijving`, async () => {
      assert(bron.includes(`'${HEKKEN}'`), 'de bron draagt de letterlijke reeks');
      const opened = await openInStore(encode(bron), 'villa.ifc', { ifcForeignContent: foreign });
      assert.equal(hekkenVan(opened), omschrijving, 'na openen');
      opened.store.getState().setProject({ description: 'Projectomschrijving ronde 10' });
      const eerste = await saveAs(opened, PLUS_30_DAGEN);
      writeIfcPair(`ronde10-villa-${label.startsWith('een Revit') ? 'revit' : 'zonder'}-${foreign ? 'aan' : 'uit'}`, 'bron', encode(bron), eerste);
      for (const flag of [false, true]) {
        const terug = await openInStore(eerste, 'villa.ifc', { ifcForeignContent: flag });
        assert.deepEqual([hekkenVan(terug), terug.store.getState().project.description], [omschrijving, 'Projectomschrijving ronde 10'],
          `na Opslaan als met de flag ${foreign ? 'aan' : 'uit'} en heropenen met de flag ${flag ? 'aan' : 'uit'}`);
      }
      const heropend = await openInStore(eerste, 'villa.ifc', { ifcForeignContent: foreign });
      heropend.store.getState().setProject({ description: 'Tweede opslag ronde 10' });
      const tweede = await saveAs(heropend, 2 * PLUS_30_DAGEN);
      for (const flag of [false, true]) {
        const terug = await openInStore(tweede, 'villa.ifc', { ifcForeignContent: flag });
        assert.deepEqual([hekkenVan(terug), terug.store.getState().project.description], [omschrijving, 'Tweede opslag ronde 10'],
          `na de tweede opslag, heropend met de flag ${flag ? 'aan' : 'uit'}`);
      }
    });
  }
}

const BONSAI_OPS_PSET = withLines(text('tests/fixtures/ifc-foreign/bonsai-4d.ifc').replace("#104=IFCTASK('22icVZXFsEZ1Ius5rjnii6',#29,'Wand A bouwen',$,",
  "#104=IFCTASK('22icVZXFsEZ1Ius5rjnii6',#29,'Wand A bouwen','Hekken \\X2\\2014\\X0\\ poort',"), [
  "#90080=IFCPROPERTYSINGLEVALUE('Bron',$,IFCLABEL('extern'),$);",
  "#90081=IFCPROPERTYSET('3OpsExternalMetadata00',#5,'OPS_ExternalMetadata',$,(#90080));",
  '#90082=IFCRELDEFINESBYPROPERTIES(\'3OpsExternalMetadataRl\',#5,$,$,(#6),#90081);']);
const zonderModel = (content: string) => {
  const idOf = (line: string) => line.slice(0, line.indexOf('='));
  const isRecord = (line: string) => /^#\d+=/.test(line);
  let lines = content.split('\n');
  const gone = new Set(lines.filter(l => IFC_BUILDING_MODEL_TYPES.has(/^#\d+=(\w+)\(/.exec(l)?.[1] ?? '')).map(idOf));
  for (;;) {
    lines = lines.filter(l => !(isRecord(l) && gone.has(idOf(l))));
    const ids = new Set(lines.filter(isRecord).map(idOf));
    const dangling = lines.filter(l => isRecord(l) && (l.slice(l.indexOf('=')).match(/#\d+/g) ?? []).some(r => !ids.has(r)));
    if (dangling.length === 0) return lines.join('\n');
    for (const l of dangling) gone.add(idOf(l));
  }
};
const STREEPJE = 'Hekken — poort';
const wandVan = (o: Opened) => o.store.getState().tasks.find(t => t.name.startsWith('Wand A bouwen'))?.description;

const ONGEBRUIKT_01 = ["#90090=IFCAPPLICATION(#2,'0.1','Open Planner Studio','OPS');"];
const LOZE_HISTORY_01 = [...ONGEBRUIKT_01, '#90091=IFCOWNERHISTORY(#3,#90090,$,.ADDED.,$,$,$,1767268800);'];
for (const [extra, variant] of [[[], 'zonder OPS-applicatie'], [ONGEBRUIKT_01, 'met een ongebruikte OPS 0.1-applicatie'],
  [LOZE_HISTORY_01, 'met een OPS 0.1-applicatie achter een ongebruikte history']] as const) for (const [label, basis, foreign] of [
  ['met model, flag aan', BONSAI_OPS_PSET, true], ['zonder model, flag aan', zonderModel(BONSAI_OPS_PSET), true],
  ['zonder model, flag uit', zonderModel(BONSAI_OPS_PSET), false]] as const) {
  const bron = withLines(basis, extra);
  await check(`ronde ${extra.length ? 12 : 11}, punt 1: IfcOpenShell-bestand met een OPS_-pset ${variant} (${label}): Opslaan als en heropenen houden het streepje`, async () => {
    const opsApps = opsAppLines(encode(bron));
    assert(bron.includes("'OPS_ExternalMetadata'") && bron.includes("'IfcOpenShell');") && opsApps.length === (extra.length ? 1 : 0)
      && opsApps.every(l => l.includes(",'0.1',")) && !/,#90091,/.test(bron), `een ander programma, een OPS_-pset, ${variant}`);
    assert.equal(/=IFCWALL\(/.test(bron), label.startsWith('met'), 'het model is er wel of niet');
    const opened = await openInStore(encode(bron), 'bonsai.ifc', { ifcForeignContent: foreign });
    assert.equal(wandVan(opened), STREEPJE, 'na openen leest #104 het streepje');
    opened.store.getState().updateTask(taskId(opened, 'Wand A bouwen'), { name: 'Wand A bouwen R' });
    const eerste = await saveAs(opened, PLUS_30_DAGEN);
    assert(!decode(eerste).includes('\\\\X2\\\\'), 'geen verdubbelde backslashes in de uitvoer');
    for (const flag of label.startsWith('met') ? [true] : [false, true]) {
      const terug = await openInStore(eerste, 'bonsai.ifc', { ifcForeignContent: flag });
      assert.deepEqual([terug.store.getState().tasks.find(t => t.name === 'Wand A bouwen R')?.description], [STREEPJE], `heropend met de flag ${flag ? 'aan' : 'uit'}`);
    }
    const heropend = await openInStore(eerste, 'bonsai.ifc', { ifcForeignContent: foreign });
    heropend.store.getState().setProject({ description: 'Tweede opslag ronde 11' });
    const tweede = await saveAs(heropend, 2 * PLUS_30_DAGEN);
    assert(!decode(tweede).includes('\\\\X2\\\\'), 'ook na de tweede opslag niet');
    const laatst = await openInStore(tweede, 'bonsai.ifc', { ifcForeignContent: foreign });
    assert.deepEqual([wandVan(laatst), laatst.store.getState().project.description], [STREEPJE, 'Tweede opslag ronde 11'], 'na de tweede opslag');
  });
}

const B108 = "#108=IFCTASK('3nYnvm_qVbnd$Ai6Exqj91',#107,'Wand B bouwen',";
const BONSAI_ACTIEVE_01 = withLines(zonderModel(BONSAI_OPS_PSET).replace(B108, B108.replace(',#107,', ',#90097,')), [
  "#90095=IFCAPPLICATION(#2,'0.2','Open Planner Studio','OPS');", "#90096=IFCAPPLICATION(#2,'0.1','Open Planner Studio','OPS');",
  '#90097=IFCOWNERHISTORY(#3,#90096,$,.ADDED.,$,$,$,1767268800);']);
for (const foreign of [false, true]) {
  await check(`ronde 13: IfcOpenShell serialiseerde, OPS 0.1 bezit #108, een 0.2-applicatie vóór de 0.1-applicatie (flag ${foreign ? 'aan' : 'uit'}): #104 houdt het streepje ${foreign ? 'bij openen, en opslaan na hernoemen weigert getypeerd (knownbug 2813)' : 'na hernoemen, opslaan en heropenen'}`, async () => {
    const bron = BONSAI_ACTIEVE_01;
    assert(bron.includes(',#90097,\'Wand B bouwen\'') && /^FILE_NAME\(.*,'IfcOpenShell [^']*','IfcOpenShell [^']*',''\);$/m.test(bron) && !/=IFCWALL\(/.test(bron)
      && bron.indexOf("'0.2','Open Planner Studio'") < bron.indexOf("'0.1','Open Planner Studio'"), 'de opzet van de reviewer');
    const opened = await openInStore(encode(bron), 'bonsai.ifc', { ifcForeignContent: foreign });
    assert.equal(wandVan(opened), STREEPJE, 'na openen leest #104 het streepje');
    opened.store.getState().updateTask(taskId(opened, 'Wand A bouwen'), { name: 'Wand A bouwen R' });
    if (foreign) {
      await assert.rejects(saveAs(opened, PLUS_30_DAGEN), (e: unknown) => e instanceof MergeNeedsPhase2Error
        && e.cases.length === 1 && e.cases[0].kind === 'niet-gedragen' && e.cases[0].sourceId === 108, 'knownbug 2813');
      return;
    }
    const eerste = await saveAs(opened, PLUS_30_DAGEN);
    assert(!decode(eerste).includes('\\\\X2\\\\'), 'geen verdubbelde backslashes in de uitvoer');
    for (const flag of [false, true]) {
      const terug = await openInStore(eerste, 'bonsai.ifc', { ifcForeignContent: flag });
      assert.equal(terug.store.getState().tasks.find(t => t.name === 'Wand A bouwen R')?.description, STREEPJE, `heropend met de flag ${flag ? 'aan' : 'uit'}`);
    }
  });
}

await check('ronde 11, punt 2a: projectinstellingen in een IFCPROPERTYSETDEFINITIONSET aan het project tellen zoals een directe verwijzing', async () => {
  const bron = OUD_DUBBEL.replace("#9285=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Contractor'),$);", "#9285=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Opgeslagen auteur'),$);");
  const verpakt = bron.replace("#184=IFCRELDEFINESBYPROPERTIES('0zb3H$8vmQwuiRsOtbGYfn',#9282,$,$,(#13),#183);",
    "#184=IFCRELDEFINESBYPROPERTIES('0zb3H$8vmQwuiRsOtbGYfn',#9282,$,$,(#13),IFCPROPERTYSETDEFINITIONSET((#183)));");
  assert(bron !== OUD_DUBBEL && verpakt !== bron, 'de bronnen zijn aangepast');
  const auteur = async (content: string) => (await openInStore(encode(content), 'bron.ifc', { ifcForeignContent: true })).store.getState().project.author;
  assert.deepEqual([await auteur(bron), await auteur(verpakt)], ['Opgeslagen auteur', 'Opgeslagen auteur'], 'direct en verpakt dezelfde opgeslagen auteur');
});

const REVIT_GEDEELD = REVIT_HISTORY.replace('#90072=IFCOWNERHISTORY(#3,#90073,$,.MODIFIED.,1793100000,#3,#90073,1793014266);',
  '#90072=IFCOWNERHISTORY(#3,#90073,$,.MODIFIED.,1793100000,#3,#90071,1793014266);');

await check('ronde 10, punt 3a: een moderne history met dezelfde velden als #6 maar een andere eigenaar-applicatie wordt niet hergebruikt', async () => {
  assert.notEqual(REVIT_GEDEELD, REVIT_HISTORY, 'de bron is aangepast');
  const opened = await openInStore(encode(REVIT_GEDEELD));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls G' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde10-gedeelde-velden', 'bron', source.bytes, prepared.bytes);
  const twin = historyRefOf(prepared.bytes, 63);
  assert(![6, 90072].includes(twin), `#63 krijgt een eigen verse history (kreeg #${twin})`);
  assert.deepEqual(twinArgs(prepared.bytes, twin)!.filter((_, k) => k !== 1), twinArgs(source.bytes, 6)!.filter((_, k) => k !== 1), `#${twin} draagt de velden van #6`);
  assert.equal(historyRefOf(prepared.bytes, 65), 90072, '#65 blijft aan #90072');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openInStore(prepared.bytes);
  reopened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
  assert.equal(historyRefOf(again.bytes, 63), twin, `#63 houdt #${twin}`);
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  for (const foreign of [true, false]) {
    const r = (await openInStore(again.bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
    assert(r.tasks.some(x => x.name === 'Build masonry walls G'), `de naam leest terug met de flag ${foreign ? 'aan' : 'uit'}`);
  }
});

const REVIT_TWEE = REVIT_HISTORY.replace(/^(#61=IFCTASK\('[^']*',)#90010,/m, '$1#6,');

await check('ronde 10, punt 3a: twee gelijke kandidaat-histories zijn geen unieke match; de tweede verhuizing krijgt een verse history', async () => {
  assert.equal(historyRefOf(encode(REVIT_TWEE), 61), 6, 'in de bron hangt #61 aan #6');
  const opened = await openInStore(encode(REVIT_TWEE));
  opened.store.getState().updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls T' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  const twin = historyRefOf(prepared.bytes, 63);
  assert(![6, 90072].includes(twin), `#63 krijgt een verse history (kreeg #${twin})`);
  assert.equal(historyRefOf(prepared.bytes, 61), 6, '#61 blijft aan #6');
  const twinLine = lineOf(prepared.bytes, twin)!;
  const copy = Math.max(...[...decode(prepared.bytes).matchAll(/^#(\d+)=/gm)].map(m => Number(m[1]))) + 1;
  const tweeling = withLines(decode(prepared.bytes).replace(/^(#59=IFCTASK\('[^']*',)#\d+,/m, `$1#${copy},`), [twinLine.replace(`#${twin}=`, `#${copy}=`)]);
  assert.equal(historyRefOf(encode(tweeling), 59), copy, `#59 hangt aan de kopie #${copy}`);
  const reopened = await openInStore(encode(tweeling));
  const between = reopened.store.getState().ifcSource!;
  reopened.store.getState().updateTask(taskId(reopened, 'Pour ground floor slab'), { name: 'Pour ground floor slab T' });
  const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
  writeIfcPair('ronde10-twee-kandidaten', 'bron', between.bytes, again.bytes);
  const fresh = historyRefOf(again.bytes, 61);
  assert(![6, twin, copy, 90072].includes(fresh), `#61 krijgt een eigen verse history, niet een van de twee gelijke kandidaten (kreeg #${fresh})`);
  assert.deepEqual(twinArgs(again.bytes, fresh)!.filter((_, k) => k !== 1), twinArgs(between.bytes, 6)!.filter((_, k) => k !== 1), `#${fresh} draagt de velden van #6`);
  for (const k of [twin, copy]) assert.equal(lineOf(again.bytes, k), lineOf(between.bytes, k), `#${k} is byte-gelijk`);
  assert.deepEqual([historyRefOf(again.bytes, 63), historyRefOf(again.bytes, 59)], [twin, copy], '#63 en #59 houden hun history');
  assert.deepEqual(mergeProblems(between.bytes, again.bytes), []);
  for (const foreign of [true, false]) {
    const r = (await openInStore(again.bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
    assert(['Build masonry walls T', 'Pour ground floor slab T'].every(n => r.tasks.some(x => x.name === n)), `de namen lezen terug met de flag ${foreign ? 'aan' : 'uit'}`);
  }
});

const REVIT_ZONDER_X2 = REVIT_HISTORY.replace(/\\X2\\[0-9A-F]+\\X0\\/g, '-');

await check('ronde 10, punt 3a: de verliestoets gebruikt hetzelfde predicaat; een verse history die in een veld van #6 afwijkt, weigert', async () => {
  assert(!REVIT_ZONDER_X2.includes('\\'), 'de proefbron heeft geen tekst waarvan de vorm van de codering afhangt');
  const opened = await openInStore(encode(REVIT_ZONDER_X2));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls V' });
  const domain = cloneDomain(opened.snapshot(opened.store));
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  const twin = historyRefOf(prepared.bytes, 63);
  assert(![6, 90072].includes(twin), `#63 krijgt een verse history (kreeg #${twin})`);
  const index = scanForeignStep(source.bytes);
  const owner1 = historyRefOf(prepared.bytes, 47);
  assert(owner1 !== twin && lineOf(source.bytes, owner1) === undefined, `#47 hangt aan de eigen history van de writer (#${owner1})`);
  const p = await lossProbe(source.bytes, domain, prepared.bytes, true, { moved: new Map([[index.chunkOf('63'), twin]]), owner1 });
  assert.deepEqual(p.run(p.o1).map(c => `${p.index.type(c)} #${p.index.id(c)}`), [], `de echte uitvoer slaagt: ${p.details.join(' | ')}`);
  for (const [veld, waarde] of [[3, '.ADDED.'], [6, '#90073'], [7, '1793014267']] as const) {
    const lines = p.o1.map(l => l.id === twin ? { ...l, args: l.args.map((a, k) => k === veld ? waarde : a) } : l);
    assert(p.run(lines).length > 0, `een verse history met veld ${veld} = ${waarde} in plaats van ${twinArgs(source.bytes, 6)![veld]} weigert`);
  }
});

const COMMENTAAR = text(RENAME_FIXTURE).replace("#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');", "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');")
  .replace('#6=IFCOWNERHISTORY(#3,#5,$,.MODIFIED.,1793100000,#3,#5,1793014266);', "#6 = IFCOWNERHISTORY ( #3 , /* #999999 O'Brien */ #5 , $ , .MODIFIED. , 1793100000 , #3 , #5 , 1793014266 ) ;");
const commentaarRegel = (bytes: Uint8Array) => /^#6 = IFCOWNERHISTORY \(.*$/m.exec(decode(bytes))?.[0];

await check("ronde 10, punt 3b: een apostrof en een #-verwijzing in STEP-commentaar in de meegevoerde 0.1-history blokkeren de opslag niet", async () => {
  assert(commentaarRegel(encode(COMMENTAAR))?.includes("/* #999999 O'Brien */"), 'de bron draagt het commentaar, met een verwijzing en een apostrof erin');
  const opened = await openInStore(encode(COMMENTAAR));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().updateTask(taskId(opened, 'Build masonry walls'), { name: 'Build masonry walls C' });
  const prepared = await saveLater(opened, PLUS_30_DAGEN);
  writeIfcPair('ronde10-commentaar', 'bron', source.bytes, prepared.bytes);
  assert.equal(commentaarRegel(prepared.bytes), commentaarRegel(source.bytes), '#6 staat met commentaar en al byte-gelijk in de uitvoer');
  assert.notEqual(historyRefOf(prepared.bytes, 63), 6, '#63 verlaat de 0.1-history');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openInStore(prepared.bytes);
  reopened.store.getState().setProject({ description: 'tweede opslag' });
  const again = await saveLater(reopened, 2 * PLUS_30_DAGEN);
  assert.equal(commentaarRegel(again.bytes), commentaarRegel(source.bytes), '#6 blijft na de tweede opslag byte-gelijk');
  assert.deepEqual(mergeProblems(prepared.bytes, again.bytes), []);
  for (const foreign of [true, false]) {
    const r = (await openInStore(again.bytes, 'bron.ifc', { ifcForeignContent: foreign })).store.getState();
    assert(r.tasks.some(x => x.name === 'Build masonry walls C'), `de naam leest terug met de flag ${foreign ? 'aan' : 'uit'}`);
  }
});

const ANDERE_PARTIJ = ["#90030=IFCPROPERTYSINGLEVALUE('Author',$,IFCTEXT('Andere auteur'),$);",
  "#90031=IFCPROPERTYSINGLEVALUE('Organization',$,IFCTEXT('Ander bedrijf'),$);",
  "#90032=IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCTEXT('Andere naam'),$);",
  "#90033=IFCPROPERTYSINGLEVALUE('ProjectDescription',$,IFCTEXT('Andere omschrijving'),$);"];
const metInstellingen = (content: string, members: string) => withLines(content.replace(
  "#183=IFCPROPERTYSET('1rq$5WVd55KZSy8k2ZiFBY',#6,'OPS_ProjectSettings',$,(#175,#176,#177,#178,#179,#180,#181,#182));",
  `#183=IFCPROPERTYSET('1rq$5WVd55KZSy8k2ZiFBY',#6,'OPS_ProjectSettings',$,(#175,#176,#177,#178,#179,#180,#181,#182,${members}));`),
  ANDERE_PARTIJ.filter(line => members.split(',').includes(line.slice(0, line.indexOf('=')))));

await check('ronde 8 en 9, punt 2: met de flag uit wint Author/Organization in de projectinstellingen alleen met het merkteken van de merge', async () => {
  const party = (o: Opened) => [o.store.getState().project.author, o.store.getState().project.company];
  const huis = text('public/examples/showcase-verbouwing-eengezinswoning.ifc');
  for (const [label, members, history] of [['auteur en bedrijf', '#90030,#90031', 'NOCHANGE'], ['het blok van vier', '#90030,#90031,#90032,#90033', 'NOCHANGE'],
    ['het blok van vier met een vastgelegde history', '#90030,#90031,#90032,#90033', 'MODIFIED'],
    ['het blok van vier met een vreemde pset aan een taak', '#90030,#90031,#90032,#90033', 'VREEMD'],
    ['het blok van vier met een vreemde pset aan een taak en een vastgelegde history', '#90030,#90031,#90032,#90033', 'VREEMD_MODIFIED']] as const) {
    const vastgelegd = SHOWCASE_VASTGELEGD.replace(/^#90006=IFCWALL\(.*\n/m, '').replace(/^#9000[1-5]=.*\n/gm, '');
    const vreemd = SHOWCASE_EXTERNE_PSET.split('\n').filter(line => /^#9000[1-9]=/.test(line)).map(line => line.replace(',(#13),#90008);', ',(#63),#90008);'));
    const basis = history === 'NOCHANGE' ? huis : history === 'MODIFIED' ? vastgelegd
      : withLines(history === 'VREEMD' ? huis : vastgelegd, vreemd);
    const bron = metInstellingen(basis, members);
    assert.notEqual(bron, withLines(huis, ANDERE_PARTIJ), `${label}: de instellingen zijn aangevuld`);
    const off = await openInStore(encode(bron), 'bron.ifc', { ifcForeignContent: false });
    assert.deepEqual(party(off), ['Contractor', 'Van Dijk Construction BV'], `${label}: een gewoon eigen bestand houdt de owner history`);
    assert.equal(off.store.getState().project.name, 'Refurbishment & Extension of a Family Home', `${label}: en de naam van het IfcProject`);
    off.store.getState().setProject({ description: 'alleen de omschrijving' });
    const saved = encode(writeIFC(cloneDomain(off.snapshot(off.store))));
    assert.equal(personNameOf(saved, historyFields(saved, historyRefOf(saved, 13)).user), 'Contractor', `${label}: Opslaan als schrijft de auteur van de owner history`);
    const back = await openInStore(saved, 'bron.ifc', { ifcForeignContent: false });
    assert.deepEqual([...party(back), back.store.getState().project.description], ['Contractor', 'Van Dijk Construction BV', 'alleen de omschrijving'],
      `${label}: en heropenen met de flag uit leest dat terug`);
  }
  const opened = await openInStore(encode(SHOWCASE_EXTERNE_PSET));
  opened.store.getState().setProject({ author: 'Nieuwe auteur', company: 'Nieuw bedrijf' });
  const merged = await saveLater(opened, PLUS_30_DAGEN);
  assert.equal(decode(merged.bytes).match(/IFCPROPERTYSINGLEVALUE\('ProjectDataInSettings',\$,IFCBOOLEAN\(\.T\.\),\$\)/g)?.length, 1,
    'de merge schrijft het merkteken naast auteur en bedrijf');
  const off = await openInStore(merged.bytes, 'bron.ifc', { ifcForeignContent: false });
  assert.deepEqual(party(off), ['Nieuwe auteur', 'Nieuw bedrijf'], 'uitvoer van de merge met een vreemd deel: de instellingen dragen auteur en bedrijf');
  const zonder = decode(merged.bytes).replace(/IFCPROPERTYSINGLEVALUE\('ProjectDataInSettings',\$,IFCBOOLEAN\(\.T\.\),\$\)/, "IFCPROPERTYSINGLEVALUE('ProjectDataInSettings',$,IFCBOOLEAN(.F.),$)");
  assert.notDeepEqual(party(await openInStore(encode(zonder), 'bron.ifc', { ifcForeignContent: false })), ['Nieuwe auteur', 'Nieuw bedrijf'],
    'zonder het merkteken op waar geldt de owner history, zoals op main');
  off.store.getState().setProject({ description: 'na de merge' });
  const saved = encode(writeIFC(cloneDomain(off.snapshot(off.store))));
  assert.deepEqual(party(await openInStore(saved, 'bron.ifc', { ifcForeignContent: false })), ['Nieuwe auteur', 'Nieuw bedrijf'], 'en blijven na Opslaan als met de flag uit');
});

const TAAK_TITEL = ["#90040=IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCTEXT('Alternate task title'),$);",
  "#90041=IFCPROPERTYSINGLEVALUE('ProjectDescription',$,IFCTEXT('Alternate task description'),$);",
  "#90042=IFCPROPERTYSET('5kq9VpZ8f4XxE3v$wQ2Lm4',#6,'OPS_ProjectSettings',$,(#90040,#90041));",
  "#90043=IFCRELDEFINESBYPROPERTIES('6kq9VpZ8f4XxE3v$wQ2Lm5',#6,$,$,(#63),#90042);"];

await check('ronde 8, punt 3: naam en omschrijving uit de instellingen komen alleen uit de set van het project, niet uit een set aan een taak', async () => {
  const opened = await openInStore(encode(SHOWCASE_EXTERNE_PSET));
  opened.store.getState().setProject({ name: 'Projectnaam uit de merge', description: 'Omschrijving uit de merge' });
  const merged = await saveLater(opened, PLUS_30_DAGEN);
  const bron = encode(withLines(decode(merged.bytes), TAAK_TITEL));
  const meta = (o: Opened) => [o.store.getState().project.name, o.store.getState().project.description];
  for (const foreign of [false, true]) {
    const o = await openInStore(bron, 'bron.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(meta(o), ['Projectnaam uit de merge', 'Omschrijving uit de merge'], `met de flag ${foreign ? 'aan' : 'uit'}: de set aan taak #63 telt niet`);
  }
  const off = await openInStore(bron, 'bron.ifc', { ifcForeignContent: false });
  off.store.getState().setProject({ description: 'alleen de omschrijving' });
  const saved = encode(writeIFC(cloneDomain(off.snapshot(off.store))));
  assert.deepEqual(meta(await openInStore(saved, 'bron.ifc', { ifcForeignContent: false })), ['Projectnaam uit de merge', 'alleen de omschrijving'],
    'Opslaan als met de flag uit en heropenen houdt de projectnaam');
});

await check('een verweesde OPS-applicatie in het model wordt niet hergebruikt', async () => {
  const opened = await openInStore(encode(withLines(text('tests/fixtures/ifc-foreign/model-ifc4.ifc'), [
    "#9300=IFCORGANIZATION($,'OpenAEC Foundation',$,$,$);",
    "#9301=IFCAPPLICATION(#9300,'0.2','Open Planner Studio','OPS');",
  ])));
  const source = opened.store.getState().ifcSource!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assert.equal(cls.classes[index.chunkOf('9301')], 4, 'het verweesde OPS-record is V');
  opened.store.getState().setProject({ description: 'met verweesd OPS-record' });
  const prepared = await save(opened);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  assert.equal(lineOf(prepared.bytes, 9301), lineOf(source.bytes, 9301), 'het verweesde record blijft byte-gelijk staan');
  assert.equal(lineOf(prepared.bytes, 9300), lineOf(source.bytes, 9300), 'zijn organisatie ook');
  const out = decode(prepared.bytes);
  const ops02 = (out.match(/^#\d+=IFCAPPLICATION\(#\d+,'0\.2','Open Planner Studio','OPS'\);$/gm) ?? []).filter(l => !l.startsWith('#9301='));
  assert.equal(ops02.length, 1, 'de writer schrijft één eigen OPS-applicatie naast het verweesde record');
  const newAppId = /^#(\d+)=/.exec(ops02[0])![1];
  assert(new RegExp(`^#\\d+=IFCOWNERHISTORY\\(#\\d+,#${newAppId},`, 'm').test(out), 'de nieuwe owner history wijst naar de eigen applicatie');
  assert(!new RegExp('^#\\d+=IFCOWNERHISTORY\\(#\\d+,#9301,', 'm').test(out), 'geen owner history wijst naar het verweesde record');
});

await check('oude bron met letterlijke tekstcodering (0.1): hernoemen naar Café slaat op en leest terug goed', async () => {
  const opened = await openInStore(encode(text('tests/fixtures/ifc-foreign/oud-eigen-0.1-plus-model.ifc')));
  const source = opened.store.getState().ifcSource!;
  const id = taskId(opened, 'Set up site');
  opened.store.getState().updateTask(id, { name: 'Café' });
  const prepared = await save(opened);
  assert.equal(opsAppLines(prepared.bytes).length, 2, 'de writer schrijft eigen 0.2-records naast de 0.1 uit de bron');
  assert(opsAppLines(prepared.bytes).some(l => l.includes(`'0.2'`) && !l.startsWith('#5=')), 'het nieuwe record heeft de STEP-coderingsmarker 0.2');
  assert(opsAppLines(prepared.bytes).some(l => l.startsWith('#5=') && l.includes(`'0.1'`)), 'het bewaarde 0.1-record staat er nog');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  const reopened = await openForeign(prepared.bytes);
  assert.equal(reopened.tasks.find(t => t.id === id)?.name, 'Café', 'de STEP-escape leest terug als Café');
  const again = await prepareIfcWrite(cloneDomain(reopened), reopened.ifcSource!);
  assert.equal(opsAppLines(again.bytes).length, 2, 'ook de volgende opslag houdt twee OPS-records (bekend als 2448)');
  const reread = await openForeign(again.bytes);
  assert.equal(reread.tasks.find(t => t.id === id)?.name, 'Café', 'na een tweede opslag leest de tekst nog steeds goed');
});

await check('een stuk dat zijn laatste verwijzing naar de planning kwijtraakt: de nieuwe bron deelt het in zoals heropenen', async () => {
  const opened = await openInStore(encode(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'),
    [`#9003=IFCRELASSIGNSTOPRODUCT('${guid('1LaatsteVerwijzing')}',$,$,$,(#51,#393),$,#354);`])));
  const source = opened.store.getState().ifcSource!;
  const sourceIndex = scanForeignStep(source.bytes);
  assert.equal(source.classes[sourceIndex.chunkOf('9003')], 3, 'in de bron: A');
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  const prepared = await save(opened);
  assert.deepEqual(listed(prepared.foreignChanges), ['gewijzigd #9003']);
  const outputIndex = scanForeignStep(prepared.bytes), outputClasses = classify(outputIndex).classes;
  assert.equal(prepared.source.classes[outputIndex.chunkOf('9003')], 4, 'na opslaan: V');
  assert.deepEqual([...prepared.source.classes], [...outputClasses]);
  opened.store.setState(s => { s.ifcSource = castDraft(prepared.source); });
  opened.store.getState().setProject({ description: 'na het wissen' });
  assert.equal((await save(opened)).foreignChanges, undefined, 'een volgende opslag lukt');
});

const MIXED = await (async () => {
  const base = decode(await settle(encode(text('tests/fixtures/ifc-foreign/council/r6sol-twee-werkplannen.ifc'))));
  return withLines(base.replace(/^(#59=IFCRELASSIGNSTOCONTROL\(.*)\(#57\),\$,#54\);/m, '$1(#57,#909),$$,#54);'), [
    "#908=IFCTASKTIME('Kind Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M2D','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','P0Y0M0D','P0Y0M0D',.F.,$,$,$,$,$,$);",
    "#909=IFCTASK('3kindTaak0000000000000',#6,'Kind',$,$,'1.1',$,$,$,.F.,$,#908,.CONSTRUCTION.);",
    "#910=IFCEVENT('0vreemdEvent0000000000',#903,'Gebeurtenis',$,$,$,$,.NOTDEFINED.,.NOTDEFINED.,$,$);",
    "#911=IFCRELNESTS('0gemengdNest0000000000',#903,$,$,#57,(#909,#910));",
  ]);
})();

await check('een gemengde relatie (§4.6): het eigen lid gaat eruit, of de relatie vervalt met haar ouder', async () => {
  const child = await openInStore(encode(MIXED));
  const source = child.store.getState().ifcSource!;
  child.store.getState().deleteTask(taskId(child, 'Kind'));
  const withoutChild = await save(child);
  assert.deepEqual(listed(withoutChild.foreignChanges), ['gewijzigd #911']);
  assert.equal(lineOf(withoutChild.bytes, 911), "#911=IFCRELNESTS('0gemengdNest0000000000',#903,$,$,#57,(#910));");
  assert.deepEqual(mergeProblems(source.bytes, withoutChild.bytes, withoutChild.foreignChanges), []);
  const reopened = await openForeign(withoutChild.bytes);
  const parent = reopened.tasks.find(t => t.name === 'Externe bronactiviteit')!;
  assert.deepEqual(parent.childIds, [], 'na heropenen heeft de ouder geen kind meer');

  const both = await openInStore(encode(MIXED));
  both.store.getState().deleteTask(taskId(both, 'Externe bronactiviteit'));
  const withoutParent = await save(both);
  assert(listed(withoutParent.foreignChanges).includes('vervallen #911'), listed(withoutParent.foreignChanges).join(', '));
  assert.equal(lineOf(withoutParent.bytes, 910), lineOf(source.bytes, 910), 'de gebeurtenis blijft (regel 4)');
  assert.deepEqual(mergeProblems(source.bytes, withoutParent.bytes, withoutParent.foreignChanges), []);
});

function ruleOn(content: string, goneIds: readonly number[]) {
  const bytes = encode(content), index = scanForeignStep(bytes), cls = classify(index);
  const outcome = applyForeignRule(foreignReferences(index, cls.classes, bytes, cls.selection.inD), new Set(goneIds));
  return { outcome, changes: foreignChangeList(outcome, index, bytes) };
}

await check('regel 1: een lijst met twee leden waarvan er één vervalt, met oude en nieuwe bytes', async () => {
  const { changes } = ruleOn(EIGEN, [53]);
  assert.deepEqual(listed(changes), ['gewijzigd #9003']);
  const [change] = changes;
  assert(change.kind === 'gewijzigd');
  assert.match(decode(change.newBytes), /,\(#51\),\$,#354\);$/);
});

await check('regel 2: een enkele verwijzing en een lijst die leeg wordt laten het stuk vervallen', async () => {
  const single = ruleOn(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'),
    [`#9002=IFCRELASSIGNSTOPROCESS('${guid('1RegelTweeEnkel')}',$,$,$,(#354),$,#51,$);`]), [51]);
  assert.deepEqual(listed(single.changes), ['vervallen #9002']);
  const empty = ruleOn(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'),
    [`#9001=IFCRELASSIGNSTOPRODUCT('${guid('1RegelTweeLijst')}',$,$,$,(#51),$,#393);`]), [51]);
  assert.deepEqual(listed(empty.changes), ['vervallen #9001']);
});

await check('regel 3: een keten van drie stukken vervalt, regel 4: wat een vervallen stuk aanwees blijft', async () => {
  const { changes } = ruleOn(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), [
    '#9004=IFCPROPERTYREFERENCEVALUE(\'Taak\',$,$,#51);',
    `#9005=IFCPROPERTYSET('${guid('1RegelDrieSet')}',$,'Pset_Keten',$,(#9004));`,
    `#9006=IFCRELDEFINESBYPROPERTIES('${guid('1RegelDrieRel')}',$,$,$,(#393),#9005);`,
  ]), [51]);
  assert.deepEqual(listed(changes), ['vervallen #9004', 'vervallen #9005', 'vervallen #9006']);
});

await check('regel 4: een losse pset blijft staan als de relatie naar de taak vervalt', async () => {
  const { changes } = ruleOn(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), [
    '#9007=IFCPROPERTYSINGLEVALUE(\'Opmerking\',$,IFCLABEL(\'blijft\'),$);',
    `#9008=IFCPROPERTYSET('${guid('1RegelVierSet')}',$,'Pset_Los',$,(#9007));`,
    `#9009=IFCRELDEFINESBYPROPERTIES('${guid('1RegelVierRel')}',$,$,$,(#51),#9008);`,
  ]), [51]);
  assert.deepEqual(listed(changes), ['vervallen #9009']);
});

await check('de bytes van een lid: commentaar en witruimte rond het lid gaan mee, de rest blijft', async () => {
  const lines = (list: string) => [`#9003=IFCRELASSIGNSTOPRODUCT('${guid('1Lid')}',$,$,$,${list},$,#354);`];
  const base = text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc');
  const cases: [string, number, string][] = [
    ['(#51 /*a*/ , /*b*/ #53)', 51, '(#53)'],
    ['(#53, #51)', 51, '(#53)'],
    ['(#53,#51,#55)', 51, '(#53,#55)'],
    ['(#51,#53,#55)', 53, '(#51,#55)'],
    ['(#51,#53,#55)', 51, '(#53,#55)'],
  ];
  for (const [list, gone, want] of cases) {
    const { changes } = ruleOn(withLines(base, lines(list)), [gone]);
    assert.equal(changes.length, 1, list);
    const [change] = changes;
    assert(change.kind === 'gewijzigd', list);
    assert.equal(decode(change.newBytes).trim(), lines(want)[0], list);
  }
  const typed = ruleOn(withLines(base, ['#9010=IFCPROPERTYSINGLEVALUE(\'Ref\',$,IFCLABEL(\'#51\'),$);',
    `#9011=IFCRELASSIGNSTOPRODUCT('${guid('1Getypeerd')}',$,$,$,(#53,#9012),$,#354);`, '#9012=IFCPROPERTYREFERENCEVALUE(\'Taak\',$,$,(#51,#53));']), [51]);
  assert.deepEqual(listed(typed.changes), ['gewijzigd #9012'], 'een # in een string telt niet; een lid van een geneste lijst gaat eruit');
});

await check('de telling bij het wissen: per stap wat er bij komt of verandert', async () => {
  const { outcome: none } = ruleOn(EIGEN, []);
  const { outcome: first } = ruleOn(EIGEN, [53]);
  const { outcome: both } = ruleOn(EIGEN, [53, 51]);
  assert.equal(foreignChangeCount(none), 0);
  assert.equal(newForeignChangeCount(none, first), 1);
  assert.equal(newForeignChangeCount(first, both), 7, 'het gewijzigde stuk vervalt nu, en telt dus weer mee');
  assert.equal(foreignChangeCount(both), 7);
  const { outcome: second } = ruleOn(EIGEN, [51]);
  assert.equal(newForeignChangeCount(second, both), 1, 'na het wissen van de eerste taak telt de tweede alleen wat erbij komt');
});

await check('verwijderen en Ctrl+Z vóór het opslaan: er vervalt niets', async () => {
  const opened = await openInStore(encode(EIGEN));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  opened.store.getState().undo();
  const prepared = await save(opened);
  assert.equal(prepared.foreignChanges, undefined);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
  for (const id of [9001, 9002, 9003, 9004, 9005, 9006, 9009]) assert.equal(lineOf(prepared.bytes, id), lineOf(source.bytes, id));
});

await check('geen melding: geen koppelingen, flag uit, of een document zonder vreemd deel', async () => {
  const opened = await openInStore(encode(EIGEN));
  opened.store.getState().deleteTask(taskId(opened, 'Apply roofing'));
  assert.equal(notices(opened).length, 0, 'een taak zonder koppelingen');
  assert.equal((await save(opened)).foreignChanges, undefined);

  const flagOff = await openInStore(encode(EIGEN));
  flagOff.store.setState(s => { s.ui.featureFlags = { ifcForeignContent: false }; });
  flagOff.store.getState().deleteTask(taskId(flagOff, 'Set up site'));
  assert.equal(notices(flagOff).length, 0, 'flag uit');

  const own = await openInStore(encode(text('public/examples/03-kantoorgebouw-zuidas.ifc')));
  assert.equal(own.store.getState().ifcSource?.foreign ?? false, false);
  own.store.getState().deleteTask(own.store.getState().tasks.find(t => t.childIds.length === 0)!.id);
  assert.equal(notices(own).length, 0, 'een document zonder vreemd deel');

  const { createAppStoreContext } = await loadStore();
  const { store } = createAppStoreContext();
  const realError = console.error;
  console.error = () => {};
  try { await store.getState().openOpenedFile({ name: 'bron.ifc', content: EIGEN, bytes: encode(EIGEN), ref: null }); }
  finally { console.error = realError; }
  assert.equal(store.getState().ifcSource ?? null, null, 'met de flag uit heeft de app geen bron, zoals main');
  assert(!store.getState().tasks.some(t => t.name === 'Set up site'), 'met de flag uit weigert de app een bestand met gebouwmodel, zoals main');
  assert.equal(store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.foreignLinksDropped').length, 0);
});

const ASSIGNMENTS = text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc')
  .replace("#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153));",
    "#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153,#9101));\n#9101=IFCPROPERTYSINGLEVALUE('3LKE2mEiGfOR4VMIq3h_xv#5',$,IFCTEXT('1|UNIFORM'),$);");

await check('de ongebruikte sleutel van een verwijderde taak staat als vervallen op de lijst en telt mee', async () => {
  const opened = await openInStore(encode(ASSIGNMENTS));
  const source = opened.store.getState().ifcSource!;
  assert.deepEqual(source.unusedKeys, [{ taskStepId: 63, propertyStepIds: [9101] }]);
  opened.store.getState().deleteTask(taskId(opened, 'Build masonry walls'));
  assert.equal(notices(opened)[0]?.params?.count, 1);
  const prepared = await save(opened);
  assert.deepEqual(prepared.foreignChanges?.map(c => [c.kind, c.id, c.kind === 'vervallen' ? c.unusedKeyOfTask : undefined]), [['vervallen', 9101, 63]]);
  const [key] = prepared.foreignChanges!;
  assert(key.kind === 'vervallen');
  assert.equal(decode(key.oldBytes).trim(), lineOf(source.bytes, 9101));
  assert.equal(lineOf(prepared.bytes, 9101), undefined);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes, prepared.foreignChanges), []);
});

await check('controle 1: niets vervalt of wijzigt zonder op de lijst te staan, en de lijst volgt uit de regel', async () => {
  const opened = await openInStore(encode(EIGEN));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  const prepared = await save(opened);
  const changes = prepared.foreignChanges!;
  const index = scanForeignStep(source.bytes), cls = classify(index);
  const problems = (bytes: Uint8Array, list: readonly ForeignChange[]) => validateMergeOutput(index, cls, source.bytes, bytes, { changes: list }).problems;
  assert.deepEqual(problems(prepared.bytes, changes), []);
  assert.notDeepEqual(problems(prepared.bytes, changes.filter(c => c.id !== 9001)), [], 'een vervallen stuk dat niet op de lijst staat');
  const still9001 = encode(withLines(decode(prepared.bytes), [lineOf(source.bytes, 9001)!]));
  assert.notDeepEqual(problems(still9001, changes.filter(c => c.id !== 9001)), [], 'een stuk dat volgens de regel vervalt, blijft staan');
  assert.notDeepEqual(problems(prepared.bytes, changes.filter(c => c.id !== 9003)), [], 'een gewijzigd stuk dat niet op de lijst staat');
  const asDropped = changes.map(c => c.id === 9003 && c.kind === 'gewijzigd' ? { kind: 'vervallen' as const, id: c.id, oldBytes: c.oldBytes } : c);
  assert.notDeepEqual(problems(prepared.bytes, asDropped), [], 'een lijst die van de regel afwijkt');
  const withOld = decode(prepared.bytes).replace(lineOf(prepared.bytes, 9003)!, lineOf(source.bytes, 9003)!);
  assert.notDeepEqual(problems(encode(withOld), changes), [], 'de uitvoer heeft niet de nieuwe bytes van de lijst');
  const wallGone = decode(prepared.bytes).replace(`${lineOf(prepared.bytes, 393)!}\n`, '');
  assert.notDeepEqual(problems(encode(wallGone), changes), [], 'een stuk vervalt zonder op de lijst te staan');
  const without9003 = decode(prepared.bytes).replace(`${lineOf(prepared.bytes, 9003)!}\n`, '');
  assert.notDeepEqual(problems(encode(without9003), asDropped), [], 'een stuk vervalt dat volgens de regel alleen een lid kwijt was');
  const brokenList = changes.map(c => c.id === 9003 && c.kind === 'gewijzigd' ? { ...c, newBytes: encode(decode(c.newBytes).replace('(#53)', '(,#53)')) } : c);
  const brokenOutput = decode(prepared.bytes).replace('(#53),$,#354)', '(,#53),$,#354)');
  assert.notDeepEqual(problems(encode(brokenOutput), brokenList), [], 'een kapotte lijst in een gewijzigd stuk');
  const tampered = changes.map(c => c.id === 9003 && c.kind === 'gewijzigd' ? { ...c, newBytes: encode(decode(c.newBytes).replace('(#53)', '(#53,#55)')) } : c);
  const tamperedOutput = decode(prepared.bytes).replace('(#53),$,#354)', '(#53,#55),$,#354)');
  assert.notDeepEqual(problems(encode(tamperedOutput), tampered), [], 'een gewijzigd stuk met een ander lid dan de regel geeft');
  const trailing = changes.map(c => c.id === 9003 && c.kind === 'gewijzigd' ? { ...c, newBytes: encode(decode(c.newBytes).replace('(#53)', '(#53,)')) } : c);
  const trailingOutput = decode(prepared.bytes).replace('(#53),$,#354)', '(#53,),$,#354)');
  assert.notDeepEqual(problems(encode(trailingOutput), trailing), [], 'een slotkomma in een gewijzigd stuk');
});

await check('een getypeerde lijst: het lid gaat eruit, en controle 1 keurt de juiste uitvoer goed', async () => {
  const opened = await openInStore(encode(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), [
    `#9030=IFCRELDEFINESBYPROPERTIES('${guid('1GetypeerdeLijst')}',$,$,$,(#393),IFCPROPERTYSETDEFINITIONSET((#51,#53)));`,
  ])));
  const source = opened.store.getState().ifcSource!;
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  const prepared = await save(opened);
  assert.deepEqual(listed(prepared.foreignChanges), ['gewijzigd #9030']);
  assert.equal(lineOf(prepared.bytes, 9030), `#9030=IFCRELDEFINESBYPROPERTIES('${guid('1GetypeerdeLijst')}',$,$,$,(#393),IFCPROPERTYSETDEFINITIONSET((#53)));`);
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes, prepared.foreignChanges), []);
});

await check('flag aan zonder vreemd deel: geen grafiek bij openen en geen melding', async () => {
  const own = encode(text('public/examples/03-kantoorgebouw-zuidas.ifc'));
  const scan = scanForeignToOpen(own);
  assert(scan.ok && scan.foreignReferences === undefined, 'zonder vreemd deel bouwt het openen geen grafiek');
  const opened = await openInStore(own);
  assert.equal(opened.store.getState().ifcSource?.foreignReferences, undefined);
});

function wideReferences(members: number): ForeignReferences {
  return { stepIds: Int32Array.of(9_000_000), groupStart: Int32Array.of(0, 1), groupSize: Int32Array.of(members),
    targetStart: Int32Array.of(0, members), targets: Int32Array.from({ length: members }, (_, k) => k + 1) };
}

await check('een brede lijst: de helft wissen is lineair werk', async () => {
  const work = (members: number) => arrayAndCollectionOperations(() => {
    const outcome = applyForeignRule(wideReferences(members), new Set(Array.from({ length: members / 2 }, (_, k) => k + 1)));
    assert.equal(outcome.trimmed.get(9_000_000)?.size, members / 2);
    assert.equal(outcome.dropped.size, 0);
  }).operations;
  const small = work(10_000), large = work(20_000);
  console.log(`   werk bij een lijst van 10.000 met 5.000 gewist: ${small}; 20.000 met 10.000 gewist: ${large}`);
  assert(large / small < 2.5, `twee keer zo breed geeft ${(large / small).toFixed(2)} keer zoveel werk; lineair is 2, kwadratisch 4`);
});

await check('een relatie met 150.000 leden: de grafiek bouwt zonder de argumentgrens', async () => {
  const members = 150_000;
  const lines = ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');", "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;'];
  for (let k = 1; k <= members; k++) lines.push(`#${k}=IFCTASK('${guid(`3T${k.toString(36)}`)}',$,'t',$,$,$,$,$,$,.F.,$,$,$);`);
  lines.push(`#${members + 1}=IFCWALL('${guid('2Wand')}',$,'Wand',$,$,$,$,$,$);`);
  lines.push(`#${members + 2}=IFCRELASSIGNSTOPRODUCT('${guid('2Rel')}',$,$,$,(${Array.from({ length: members }, (_, k) => `#${k + 1}`).join(',')}),$,#${members + 1});`);
  lines.push('ENDSEC;', 'END-ISO-10303-21;');
  const bytes = encode(lines.join('\n')), index = scanForeignStep(bytes);
  const classes = new Uint8Array(index.count), inD = new Uint8Array(index.count);
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const task = index.type(i) === 'IFCTASK';
    classes[i] = task ? 1 : index.type(i) === 'IFCWALL' ? 4 : 3;
    inD[i] = task ? 1 : 0;
  }
  const references = foreignReferences(index, classes, bytes, inD);
  assert.equal(references.targets.length, members);
  assert.deepEqual([...references.groupSize], [members]);
});

await check('een vreemd lid in een eigen pset van een verwijderde taak blijft als los stuk staan (§4.2 stap 3)', async () => {
  const bytes = await settle(encode(text('tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc')
    .replace("IFCTEXT('[]')", `IFCTEXT('[{"id":"n1","text":"Bouwhek plaatsen","done":false}]')`)));
  const opened = await openInStore(bytes);
  const source = opened.store.getState().ifcSource!;
  assert(lineOf(source.bytes, 9100)?.includes('VendorSecretNote'));
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  assert.equal(notices(opened).length, 0, 'een vreemd lid vervalt niet en telt dus niet mee');
  const prepared = await save(opened);
  assert.equal(prepared.foreignChanges, undefined);
  assert.equal(lineOf(prepared.bytes, 9100), lineOf(source.bytes, 9100), 'het lid staat er nog, byte-gelijk');
  assert(!/OPS_TaskNotes',\$,\([^)]*#9100\)/.test(decode(prepared.bytes)), 'geen pset meer voor de verwijderde taak');
  assert.deepEqual(mergeProblems(source.bytes, prepared.bytes), []);
});

await check('de verwijzingen bij openen zijn dezelfde als die de merge uit de bron haalt', async () => {
  const bytes = encode(EIGEN), index = scanForeignStep(bytes), cls = classify(index);
  const opened = scanForeignToOpen(bytes);
  assert(opened.ok);
  assert.deepEqual(opened.foreignReferences, foreignReferences(index, cls.classes, bytes, cls.selection.inD));
  const store = await openInStore(bytes);
  assert.deepEqual(store.store.getState().ifcSource!.foreignReferences, opened.foreignReferences);
  const gone = goneStepIds(store.store.getState().ifcSource!.stepIds, { ...store.store.getState(), resourceCalendars: store.store.getState().calendars });
  assert.equal(gone.size, 0, 'zonder bewerking is er niets verdwenen');
});

await check('een beschadigde complexe instantie op de wijzigingslijst: de uitvoercontrole eindigt met een weigering', async () => {
  const opened = await openInStore(encode(withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), [
    `#9050=(IFCRELASSIGNS((#51),$),IFCRELASSIGNSTOPRODUCT(#393),IFCRELATIONSHIP(),IFCROOT('${guid('1Complex')}',$,$,$));`,
  ])));
  assert(opened.store.getState().ifcSource, 'het bestand opent');
  opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
  let refusal: unknown;
  try { await save(opened); } catch (error) { refusal = error; }
  assert(refusal instanceof MergeNeedsPhase2Error, 'het opslaan weigert');
  assert(refusal.cases.some(c => c.kind === 'uitvoer-controle'), refusal.cases.map(c => c.kind).join(', '));
});

function reversedChain(length: number) {
  const lines: string[] = [];
  for (let k = length - 1; k >= 0; k--) {
    lines.push(`#${9100 + length - 1 - k}=IFCPROPERTYREFERENCEVALUE('k${k}',$,$,#${k === 0 ? 51 : 9100 + length - k});`);
  }
  return withLines(text('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), lines);
}

await check('een lange keten in omgekeerde bronvolgorde: de uitvoercontrole doet lineair werk', async () => {
  const work = async (length: number) => {
    const opened = await openInStore(encode(reversedChain(length)));
    const source = opened.store.getState().ifcSource!;
    opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
    const prepared = await save(opened);
    assert((prepared.foreignChanges ?? []).filter(c => c.kind === 'vervallen' && c.id >= 9100).length === length, 'de hele keten vervalt');
    const index = scanForeignStep(source.bytes), cls = classify(index);
    const { result, operations } = arrayAndCollectionOperations(() =>
      validateMergeOutput(index, cls, source.bytes, prepared.bytes, { changes: prepared.foreignChanges }));
    assert.deepEqual(result.problems, []);
    return operations;
  };
  const small = await work(400), large = await work(800);
  console.log(`   werk van de uitvoercontrole bij een keten van 400: ${small}; van 800: ${large}`);
  assert(large / small < 2.6, `twee keer zo lang geeft ${(large / small).toFixed(2)} keer zoveel werk; lineair is 2, kwadratisch 4`);
});

await check('een lange keten met één brede pset over alle leden: de uitvoercontrole telt elke vervallen verwijzing één keer', async () => {
  const work = async (length: number) => {
    const members = Array.from({ length }, (_, k) => `#${9100 + k}`).join(',');
    const opened = await openInStore(encode(withLines(reversedChain(length),
      [`#9000=IFCPROPERTYSET('0BredeKeten000000000000',$,'Pset_Keten',$,(${members}));`])));
    const source = opened.store.getState().ifcSource!;
    opened.store.getState().deleteTask(taskId(opened, 'Set up site'));
    const prepared = await save(opened);
    assert.equal((prepared.foreignChanges ?? []).filter(c => c.kind === 'vervallen' && c.id >= 9000).length, length + 1, 'de keten en de pset vervallen');
    const index = scanForeignStep(source.bytes), cls = classify(index);
    const { result, operations } = arrayAndCollectionOperations(() =>
      validateMergeOutput(index, cls, source.bytes, prepared.bytes, { changes: prepared.foreignChanges }));
    assert.deepEqual(result.problems, []);
    return operations;
  };
  const small = await work(400), large = await work(800);
  console.log(`   werk van de uitvoercontrole met een brede pset bij 400: ${small}; bij 800: ${large}`);
  assert(large / small < 2.6, `twee keer zo lang geeft ${(large / small).toFixed(2)} keer zoveel werk; lineair is 2, kwadratisch 4`);
});

function historySteps(run: () => void): number {
  const prototype = Array.prototype as unknown as Record<symbol, (this: unknown[]) => Iterator<unknown>>;
  const original = prototype[Symbol.iterator]!;
  let steps = 0;
  prototype[Symbol.iterator] = function (this: unknown[]) {
    const inner = original.call(this);
    if (this.length < 90) return inner;
    return { next: () => { steps++; return inner.next(); }, [Symbol.iterator]() { return this; } } as unknown as Iterator<unknown>;
  };
  try { run(); } finally { prototype[Symbol.iterator] = original; }
  return steps;
}

await check('Opnieuw kiest de stap één keer, ook met de flag uit en zonder vreemd deel', async () => {
  for (const flag of [false, true]) {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: flag }; });
    store.getState().newProject();
    const ids = [store.getState().addTask({ name: 'a' }), store.getState().addTask({ name: 'b' })];
    for (let k = 0; k < 150; k++) store.getState().updateTask(ids[k % 2]!, { name: `t${k}` });
    store.getState().undo();
    const redo = historySteps(() => store.getState().redo());
    const undo = historySteps(() => store.getState().undo());
    console.log(`   flag ${flag ? 'aan' : 'uit'}: Opnieuw ${redo}, Ongedaan maken ${undo} stappen door de geschiedenis`);
    assert(store.getState().historyEvents.length >= 90 && undo >= 90, 'Ongedaan maken loopt de geschiedenis één keer door');
    assert(redo < undo * 1.3, `Opnieuw loopt ${(redo / undo).toFixed(2)} keer zo vaak door de geschiedenis; één keuze is ongeveer 1, twee keuzes ongeveer 2`);
  }
});

console.log(`Verwijderen met gegevens van andere programma's: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
