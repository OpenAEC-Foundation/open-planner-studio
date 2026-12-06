import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { proofCanWrite, proofCanWritePlanning, taskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { handleIfcSaveRequest, outputFromResult, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { checkVoltooid } from './checkKit';
import { withWall } from './ifcEigenKern';
import { applyEdit, cloneDomain, EditNotAppliedError, openForeign, ordinaryEdits, plannerEdits, type Domain } from './ifcMergeKern';
import { installDeterminism } from './ifcPariteitKern';

const reseed = installDeterminism();
const document = 'dagmaten';
const files = ['v2026.9.0-17-cijfers-10-villa-wassenaar.ifc', 'v2026.9.0-urentaak-10-villa-wassenaar.ifc'];
const precise = (value: number | undefined) => typeof value === 'number' && value !== Math.round(value * 1e6) / 1e6;
let request = 0;

async function firstSave(input: Domain, source: IfcSource) {
  const job = { kind: 'merge', document, source, input: { ...input, writeMode: 'merge' }, checkRename: true, keepRenameCandidate: true } as const;
  const { response } = await handleIfcSaveRequest({ id: ++request, job }, new WorkerMirrors());
  assert('result' in response && response.result.kind === 'merge', JSON.stringify(response).slice(0, 400));
  const output = outputFromResult(job, response.result);
  assert(output.prepared && response.result.candidate);
  return { source: output.prepared.source, index: response.result.candidate as RenameIndex };
}

async function provenSecond(first: { source: IfcSource; index: RenameIndex }, next: Domain) {
  const input = { ...next, writeMode: 'merge' as const };
  const intent = taskSaveIntent(first.source.opened!, input);
  if (!intent) return undefined;
  const identity = { document, source: first.source, index: first.index };
  const ask = async (body: object) => {
    const { response } = await handleIfcSaveRequest({ id: ++request, ...body } as Parameters<typeof handleIfcSaveRequest>[0], new WorkerMirrors());
    assert(!('error' in response), `${intent.kind}: ${JSON.stringify('error' in response ? response.error.data : response)}`);
    return 'result' in response;
  };
  if (proofCanWrite(intent, first.index) && await ask(intent.kind === 'rename' ? { rename: { ...identity, edit: intent.edit } }
    : intent.kind === 'task-time' ? { taskTimes: { ...identity, edits: intent.edits } }
      : intent.kind === 'task-structure' ? { taskStructure: { ...identity, edit: intent.edit } }
        : intent.kind === 'relations' ? { relations: { ...identity, edit: intent.edit } }
          : intent.kind === 'resources' ? { resources: { ...identity, edit: intent.edit } }
            : intent.kind === 'calendars' ? { calendars: { ...identity, edit: intent.edit } }
              : { projectSettings: { ...identity, edit: intent.edit } })) return { kind: intent.kind, proven: true };
  const planning = carriesPlanningStamp(first.source.bytes) && proofCanWritePlanning(first.index) && await ask({ planning: { ...identity, input } });
  return { kind: planning ? 'planning' : intent.kind, proven: planning };
}

let proven = 0;
for (const file of files) {
  const opened = await openForeign(withWall(new Uint8Array(readFileSync(new URL(`./fixtures/oude-tags/${file}`, import.meta.url)))));
  assert(opened.ifcSource?.foreign, file);
  const lengthen = [...plannerEdits(opened, 3), ...ordinaryEdits(opened)].find(edit => edit.kind === 'duur' && !edit.notApplicable);
  assert(lengthen, file);
  reseed(804);
  const edited = await applyEdit(lengthen, cloneDomain(opened));
  assert(edited.tasks.some(task => precise(task.time.scheduleDuration)), `${file}: de eerste bewerking geeft een duur van meer dan zes decimalen`);
  const first = await firstSave(edited, opened.ifcSource);
  const kinds = new Set<string>();
  for (const edit of [...plannerEdits(edited, 2), ...ordinaryEdits(edited)]) {
    if (edit.kind === 'niets' || edit.notApplicable) continue;
    let next: Domain;
    try { next = await applyEdit(edit, cloneDomain(edited)); }
    catch (error) { if (error instanceof EditNotAppliedError) continue; throw error; }
    const outcome = await provenSecond(first, next);
    if (!outcome) continue;
    assert.ok(outcome.proven, `${file}, ${edit.kind} (${edit.label}): de tweede opslag bereikt haar bewezen soort ${outcome.kind}`);
    kinds.add(outcome.kind);
    proven++;
  }
  assert.ok(kinds.size > 0, file);
}
console.log(`OK een oude duur van meer dan zes decimalen: ${proven} tweede opslagen bereiken hun bewezen soort`);
checkVoltooid();
