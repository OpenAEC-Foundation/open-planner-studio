import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proofCanWrite, proofCanWritePlanning, taskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { classify } from '@/services/ifc/foreign/classify';
import { assignmentBindingProblems } from '@/services/ifc/foreign/departures';
import { readIfcBytes } from '@/services/ifc/foreign/ifcBytesRoute';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import { planningCanon } from '@/services/ifc/foreign/planningCanon';
import { handleIfcSaveRequest, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { recoveryPlanningText } from '@/services/recovery/recoveryPendingSource';
import { recoverySnapshotReadsSamePlanning } from '@/services/ifc/foreign/mergeNativeRename';
import { ROOT } from './ifcBonsaiPin';
import { storeEdit } from './ifcAppRoute';
import { applyEdit, cloneDomain, EditNotAppliedError, openForeign, ordinaryEdits, plannerEdits, type Domain, type EditKind } from './ifcMergeKern';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

installDeterminism();
const document = 'tweede-bewijs';
let message = 0;

async function bound(source: IfcSource) {
  const mirrors = new WorkerMirrors(), opening = ++message;
  const { response: scanned } = await handleIfcSaveRequest({ id: opening, scanOpen: source.bytes }, mirrors);
  assert.ok('openScan' in scanned && scanned.openScan.ok && scanned.sha256 === source.sha256);
  for (let turn = 0; turn < 2000 && mirrors.openings.get(opening)?.native === undefined; turn++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const { bytes: _bytes, ...metadata } = source;
  const { response } = await handleIfcSaveRequest({ id: ++message, bindOpening: { document, source: metadata, opening } }, mirrors);
  assert.ok('openingProof' in response && response.openingProof);
  return { mirrors, index: response.openingProof };
}

async function edited(opened: Domain, kind: EditKind, label?: RegExp): Promise<Domain> {
  for (const edit of [...plannerEdits(opened, 3), ...ordinaryEdits(opened)]) {
    if (edit.kind !== kind || (label && !label.test(edit.label))) continue;
    try { return await applyEdit(edit, cloneDomain(opened)); } catch (error) { if (!(error instanceof EditNotAppliedError)) throw error; }
  }
  throw new Error('Geen toepasbare bewerking ' + kind);
}

const fixture = (file: string) => new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign', file)));

async function reopenedAfterGuardedSave(file: string, first: (opened: Domain) => Promise<Domain>, bytes = fixture(file)) {
  const opened = await openForeign(bytes);
  const { response } = await handleIfcSaveRequest({ id: ++message, job: { kind: 'merge', document, source: opened.ifcSource!,
    input: { ...await first(opened), writeMode: 'merge' }, checkRename: true } }, new WorkerMirrors());
  assert.ok('result' in response && response.result.kind === 'merge', file + ': de eerste opslag schrijft bewaakt');
  assert.ok(carriesPlanningStamp(response.result.prepared.bytes), file + ': de bewaakte uitvoer draagt het planningsstempel');
  return openForeign(response.result.prepared.bytes);
}

async function provenSave(source: IfcSource, input: Domain): Promise<PreparedIfcWrite | undefined> {
  const { mirrors, index } = await bound(source);
  const identity = { document, source, index, fromOpen: true as const };
  const intent = taskSaveIntent(source.opened!, input);
  if (intent && proofCanWrite(intent, index)) {
    const request = intent.kind === 'relations' ? { relations: { ...identity, edit: intent.edit } }
      : intent.kind === 'task-structure' ? { taskStructure: { ...identity, edit: intent.edit } } : undefined;
    const response = request && (await handleIfcSaveRequest({ id: ++message, ...request }, mirrors)).response;
    if (response && 'result' in response && response.result.kind === 'merge') return response.result.prepared;
  }
  if (!proofCanWritePlanning(index)) return undefined;
  const { response } = await handleIfcSaveRequest({ id: ++message, planning: { ...identity, input: { ...input, writeMode: 'merge' } } }, mirrors);
  return 'result' in response && response.result.kind === 'merge' ? response.result.prepared : undefined;
}

let compactSnapshots = 0;

async function sameRecoveredPlanning(label: string, prepared: PreparedIfcWrite) {
  const plan = prepared.recoveryPlan;
  if (!plan) return;
  if (plan.snapshot) compactSnapshots++;
  const text = recoveryPlanningText(prepared.bytes, plan, prepared.source.lineEnding) + 'ENDSEC;\nEND-ISO-10303-21;\n';
  const recovered = await readIfcBytes(new TextEncoder().encode(text)), saved = await readIfcBytes(prepared.bytes);
  assert.equal(planningCanon(recovered as Domain), planningCanon(saved as Domain), label + ': het herstelplan leest dezelfde planning als het opgeslagen bestand');
}

async function secondSave(file: string, kind: EditKind, label?: RegExp) {
  const reopened = await reopenedAfterGuardedSave(file, opened => edited(opened, kind, label));
  const prepared = await provenSave(reopened.ifcSource!, await edited(reopened, kind, label));
  assert.ok(prepared, file + ' · ' + kind + ': de tweede opslag na heropenen is bewezen');
  await sameRecoveredPlanning(file + ' · ' + kind, prepared);
  console.log('OK tweede bewijs ' + file + ' · ' + kind);
}

async function recreatedAssignment() {
  const file = 'bonsai-4d.ifc';
  const reopened = await reopenedAfterGuardedSave(file, opened => edited(opened, 'baseline-vastleggen'));
  const source = reopened.ifcSource!;
  const task = reopened.tasks.find(t => t.name === 'Wand A bouwen' && reopened.assignments.some(a => a.taskId === t.id))!;
  const crew = reopened.resources.find(r => r.name === 'Metselploeg')!;
  const old = reopened.assignments.find(a => a.taskId === task.id && a.resourceId === crew.id)!;
  const kept = await storeEdit(cloneDomain(reopened), s => { s.saveBaseline('Tweede baseline'); });
  const keptSave = await provenSave(source, kept);
  assert.ok(keptSave, file + ': een tweede opslag met de bewaarde toewijzing is bewezen');
  const input = await storeEdit(cloneDomain(reopened), s => { s.unassignResource(old.id); s.assignResource(task.id, crew.id, old.unitsPerDay); });
  assert.ok(input.assignments.some(a => a.taskId === task.id && a.resourceId === crew.id && a.id !== old.id));
  const prepared = await provenSave(source, input);
  if (prepared) {
    const before = scanForeignStep(source.bytes), after = scanForeignStep(prepared.bytes);
    assert.deepEqual(assignmentBindingProblems(before, classify(before), after, { stepIds: source.stepIds, before: source.opened!, after: input }), [],
      file + ': de bewezen uitvoer bindt de opnieuw toegewezen ploeg aan de oude vreemde relatie');
  }
  assert.equal(prepared, undefined, file + ': een opnieuw toegewezen ploeg in een bewaarde relatie gaat via de bewaakte route');
  console.log('OK tweede bewijs ' + file + ' · opnieuw toegewezen ploeg');
}

const baselineTaskRows = [
  "#910=IFCWORKSCHEDULE('2bLqQ0000000000000000a',#6,'Vreemde basislijn',$,$,$,'2026-08-26T20:21:10',$,$,$,$,$,'2026-09-01T07:00:00',$,.BASELINE.);",
  "#911=IFCTASK('2bLqQ0000000000000000b',#6,'Alleen in de basislijn',$,$,'B1',$,$,$,.F.,$,$,.CONSTRUCTION.);",
  "#912=IFCRELASSIGNSTOCONTROL('2bLqQ0000000000000000c',#6,$,$,(#911),$,#910);",
];

async function baselineTaskBesideLiveTask(label: string, rows: readonly string[], reached: boolean) {
  const file = 'council/r6sol-twee-werkplannen-na-volgorderegel.ifc';
  const text = new TextDecoder().decode(fixture(file)).replace('ENDSEC;\nEND-ISO', [...baselineTaskRows, ...rows].join('\n') + '\nENDSEC;\nEND-ISO');
  const reopened = await reopenedAfterGuardedSave(file, opened => edited(opened, 'baseline-vastleggen'), new TextEncoder().encode(text));
  const prepared = await provenSave(reopened.ifcSource!, await edited(reopened, 'baseline-vastleggen'));
  assert.ok(prepared, label + ': de tweede opslag na heropenen is bewezen');
  const plan = prepared.recoveryPlan?.snapshot;
  assert.ok(plan, label + ': de bewezen tweede opslag houdt een compact herstelplan');
  await sameRecoveredPlanning(label, prepared);
  const index = scanForeignStep(prepared.bytes), { selection } = classify(index);
  const ranges = [...plan.retained, [plan.ownedStart, prepared.recoveryPlan!.ownedEnd] as const];
  const parts: number[] = [];
  for (let part = 0; part < index.count; part++) {
    if (index.isEntity(part) && ranges.some(([start, end]) => index.entityStart(part) >= start && index.entityStart(part) < end)) parts.push(part);
  }
  const task = index.chunkOf('911'), control = index.chunkOf('912');
  assert.equal(parts.includes(task), reached, label + ': de basislijntaak staat ' + (reached ? 'wel' : 'niet') + ' in het herstelplan');
  assert.equal(parts.includes(control), reached, label + ': de basislijntaak staat alleen met haar schemarelatie in het herstelplan');
  assert.ok(recoverySnapshotReadsSamePlanning(index, part => parts.includes(part), parts, selection), label + ': het bewijs aanvaardt het herstelplan');
  const without = parts.filter(part => part !== control);
  if (reached) {
    assert.equal(recoverySnapshotReadsSamePlanning(index, part => without.includes(part), without, selection), false,
      label + ': het bewijs weigert een herstelplan zonder die relatie');
  }
  console.log('OK herstelplan ' + label);
}

await baselineTaskBesideLiveTask('groep over een live taak en een basislijntaak', [
  "#913=IFCGROUP('2bLqQ0000000000000000d',#6,'Werkpakket',$,$);",
  "#914=IFCRELASSIGNSTOGROUP('2bLqQ0000000000000000e',#6,$,$,(#57,#911),$,#913);",
], false);
await baselineTaskBesideLiveTask('volgorde van een live taak naar een basislijntaak', [
  "#915=IFCRELSEQUENCE('2bLqQ0000000000000000f',#6,$,$,#57,#911,$,.FINISH_START.,$);",
], true);
await secondSave('crlf-commentaar.ifc', 'relatie-erbij');
await secondSave('crlf-commentaar.ifc', 'baseline-vastleggen');
await secondSave('council/r6sol-twee-werkplannen-na-volgorderegel.ifc', 'taak-erbij');
await secondSave('council/r6sol-twee-werkplannen-na-volgorderegel.ifc', 'baseline-vastleggen');
for (const kind of ['baseline-vastleggen', 'duur', 'taak-erbij'] as EditKind[]) {
  await secondSave('twee-werkplannen.ifc', kind);
  await secondSave('council/r5sol-gedeelde-calendar-pset.ifc', kind);
}
await recreatedAssignment();
assert.ok(compactSnapshots > 0, 'minstens één bewezen tweede opslag houdt een compact herstelplan');
console.log('OK compacte herstelplannen: ' + compactSnapshots);
checkVoltooid();
