import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proofCanWrite, proofCanWritePlanning, taskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import { handleIfcSaveRequest, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { ROOT } from './ifcBonsaiPin';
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

async function secondSave(file: string, kind: EditKind, label?: RegExp) {
  const opened = await openForeign(new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign', file))));
  const first = await edited(opened, kind, label);
  const { response } = await handleIfcSaveRequest({ id: ++message, job: { kind: 'merge', document, source: opened.ifcSource!,
    input: { ...first, writeMode: 'merge' }, checkRename: true } }, new WorkerMirrors());
  assert.ok('result' in response && response.result.kind === 'merge', file + ': de eerste opslag schrijft bewaakt');
  assert.ok(carriesPlanningStamp(response.result.prepared.bytes), file + ': de bewaakte uitvoer draagt het planningsstempel');
  const reopened = await openForeign(response.result.prepared.bytes);
  const source = reopened.ifcSource!;
  const input = await edited(reopened, kind, label);
  const { mirrors, index } = await bound(source);
  const identity = { document, source, index, fromOpen: true as const };
  const intent = taskSaveIntent(source.opened!, input);
  let proven = false;
  if (intent && proofCanWrite(intent, index)) {
    const request = intent.kind === 'relations' ? { relations: { ...identity, edit: intent.edit } }
      : intent.kind === 'task-structure' ? { taskStructure: { ...identity, edit: intent.edit } } : undefined;
    if (request) proven = 'result' in (await handleIfcSaveRequest({ id: ++message, ...request }, mirrors)).response;
  }
  if (!proven && proofCanWritePlanning(index)) {
    proven = 'result' in (await handleIfcSaveRequest({ id: ++message, planning: { ...identity, input: { ...input, writeMode: 'merge' } } }, mirrors)).response;
  }
  assert.ok(proven, file + ' · ' + kind + ': de tweede opslag na heropenen is bewezen');
  console.log('OK tweede bewijs ' + file + ' · ' + kind);
}

await secondSave('crlf-commentaar.ifc', 'relatie-erbij');
await secondSave('crlf-commentaar.ifc', 'baseline-vastleggen');
await secondSave('council/r6sol-twee-werkplannen-na-volgorderegel.ifc', 'taak-erbij');
await secondSave('council/r6sol-twee-werkplannen-na-volgorderegel.ifc', 'baseline-vastleggen');
checkVoltooid();
