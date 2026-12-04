import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { handleIfcSaveRequest, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { MINUTE_MODEL_TIME_MODEL } from '@/services/ifc/ifcConstants';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';
import { withWall } from './ifcEigenKern';
import { applyEdit, cloneDomain, openForeign, ordinaryEdits, plannerEdits, type Domain, type EditKind } from './ifcMergeKern';
import { installDeterminism } from './ifcPariteitKern';

const reseed = installDeterminism();
const models = ['model-ifc4.ifc', 'model-ifc4x3.ifc'] as const;
const kitDigest = 'cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c';
let kitBytes: Buffer | undefined;
const commonLegacyActions = {
  'baseline-vastleggen': 1, duur: 1, 'kalender-erbij': 1, 'resource-erbij': 1, 'taak-erbij': 1, voortgang: 1,
};
type LegacyActions = Partial<Record<EditKind, number | readonly number[]>>;
const legacyFixtures: readonly { path: string; actions: LegacyActions; count: number }[] = [
  { path: './fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc', count: 172, actions: {
    ...commonLegacyActions, 'andere-ouder': 40, 'niveau-hoger': 40, 'relatie-erbij': 40,
    'taak-wissen': Array.from({ length: 38 }, (_, index) => index + 2), 'volgorde-kinderen': 8,
  } },
  { path: '../fixtures/ifc-foreign/eigen-plus-model-oud-dubbel.ifc', count: 19, actions: { 'relatie-erbij': 19 } },
  { path: './fixtures/h7-kalender-oude-writer.ifc', count: 17, actions: {
    ...commonLegacyActions, doorrekenen: 1, 'relatie-erbij': 5, 'taak-wissen': 4, 'volgorde-kinderen': 1,
  } },
  { path: './fixtures/h7-tijden-oude-writer.ifc', count: 17, actions: {
    ...commonLegacyActions, doorrekenen: 1, 'relatie-erbij': 5, 'taak-wissen': [0, 1, 2, 4], 'volgorde-kinderen': 1,
  } },
];

type Sample = {
  seed: number;
  model: (typeof models)[number] | 'KIT';
  tasks: number;
  resources: number;
  forms: readonly ('calendar' | 'notes' | 'splits' | 'bom' | 'crlf')[];
  edits: number;
};

function sample(seed: number): Sample {
  reseed(seed);
  return {
    seed,
    model: seed % 30 === 0 && process.env.OPS_IFC_ORACLE_MODEL ? 'KIT' : models[seed % models.length],
    tasks: 8 + Math.floor(Math.random() * 33),
    resources: Math.floor(Math.random() * 8),
    forms: (['calendar', 'notes', 'splits', 'bom', 'crlf'] as const).filter(() => Math.random() < 0.6),
    edits: 1 + Math.floor(Math.random() * 3),
  };
}

const document = 'opslagproef';

async function prepareSource(source: IfcSource) {
  const mirrors = new WorkerMirrors();
  const request = await handleIfcSaveRequest({ id: 1, scanOpen: source.bytes }, mirrors);
  assert('openScan' in request.response && request.response.openScan.ok);
  const ready = await handleIfcSaveRequest({
    id: 2, prepareRename: { document, source, opening: 1, onlyWritten: true },
  }, mirrors);
  assert('renameReady' in ready.response);
  const opened = mirrors.renames.get(document);
  assert(opened?.mergeSourceScan);
  return { mirrors, opened: { ...opened } };
}

async function save(input: Domain, source: IfcSource, prepared: Awaited<ReturnType<typeof prepareSource>>) {
  const { mirrors, opened } = prepared;
  mirrors.renames.set(document, { ...opened });
  const { response } = await handleIfcSaveRequest({
    id: 3, job: { kind: 'merge', document, source, input: { ...input, writeMode: 'merge' }, checkRename: true, keepRenameCandidate: true },
  }, mirrors);
  if ('error' in response) {
    const cases = (response.error.data as { cases?: MergeNeedsPhase2Error['cases'] } | undefined)?.cases;
    if (response.error.type === 'MergeNeedsPhase2Error' && cases) throw new MergeNeedsPhase2Error(cases);
    throw new Error(`${response.error.type}: ${response.error.message}`);
  }
  assert('result' in response && response.result.kind === 'merge');
  assert.equal(response.result.prepared.source.renameProof?.checked, 'full');
  return response.result.prepared;
}

async function saveDeferred(input: Domain, source: IfcSource, prepared: Awaited<ReturnType<typeof prepareSource>>) {
  const { mirrors } = prepared;
  const { response, transfer } = await handleIfcSaveRequest({
    id: 3, job: { kind: 'merge', document, openingSha256: source.sha256, input: { ...input, writeMode: 'merge' },
      checkRename: true, placeThenPrepare: true, keepRenameCandidate: true },
  }, mirrors, true);
  assert('result' in response && response.result.kind === 'merge-append', JSON.stringify(response));
  assert.equal(response.result.appendPrefix, source.chunkStarts[source.chunkStarts.length - 2]);
  assert.deepEqual(transfer, [response.result.bytes.buffer]);
  assert(mirrors.pendingAppends.has(document));
  const { appendPrefix, bytes, sha256 } = structuredClone(response.result, { transfer });
  const placed = new Uint8Array(appendPrefix + bytes.length);
  placed.set(source.bytes.subarray(0, appendPrefix));
  placed.set(bytes, appendPrefix);
  assert.equal(createHash('sha256').update(placed).digest('hex'), sha256);
  const completed = await handleIfcSaveRequest({ id: 4, completeAppend: { document, sha256 } }, mirrors, true);
  assert('appendSource' in completed.response, JSON.stringify(completed.response));
  assert.equal(completed.response.appendSource.sha256, sha256);
  assert(!mirrors.pendingAppends.has(document));
  const reference = await save(input, source, prepared);
  assert.deepEqual(placed.subarray(0, appendPrefix), reference.bytes.subarray(0, appendPrefix));
  assert.deepEqual(placed, reference.bytes);
  console.log('OK uitgestelde merge-append: modelprefix, plaatsing, vingerafdruk en bronmetadata kloppen');
}

function modelBytes(name: Sample['model']): Buffer {
  if (name !== 'KIT') return readFileSync(new URL(`../fixtures/ifc-foreign/${name}`, import.meta.url));
  if (!kitBytes) {
    const path = process.env.OPS_IFC_ORACLE_MODEL;
    assert(path, 'Geef het KIT-model mee via OPS_IFC_ORACLE_MODEL');
    const bytes = readFileSync(path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), kitDigest, 'Andere KIT-bron');
    kitBytes = bytes;
  }
  return kitBytes;
}

async function generated({ seed, model: name, tasks, resources, forms, edits }: Sample, deferred = false) {
  reseed(seed);
  const model = modelBytes(name);
  const bytes = forms.includes('crlf') || forms.includes('bom')
    ? new TextEncoder().encode((forms.includes('bom') ? '\uFEFF' : '') + (forms.includes('crlf')
      ? model.toString('utf8').replace(/\r?\n/g, '\r\n') : model.toString('utf8')))
    : new Uint8Array(model);
  const { store, snapshot } = await openInStore(bytes, name === 'KIT' ? 'KIT.ifc' : name);
  const initial = snapshot(store);
  const source = initial.ifcSource;
  assert(source?.buildingModel && initial.tasks.length === 0);
  const plan = generateBenchmarkProject(tasks, { seed, resourceCount: resources });
  const project = { ...plan.project, id: initial.project.id, calendarId: initial.calendar.id, ifcSchema: initial.project.ifcSchema };
  const calendar = { ...plan.calendar, id: initial.calendar.id };
  const leaf = plan.tasks.find(task => !task.childIds.length && !task.isMilestone)!;
  if (forms.includes('notes')) leaf.notes = [{ id: 'oracle-note', text: "Réunion — 'accès'\nNiveau #2", done: seed % 2 === 0 }];
  if (forms.includes('splits')) leaf.splitGaps = [{ afterMinutes: 45, gapMinutes: 30, source: 'user' }];
  if (forms.includes('calendar')) {
    const other = { ...calendar, id: 'oracle-calendar', name: 'Andere werkweek', workDays: [1, 2, 3, 4], workStartHour: 8, workEndHour: 16 };
    plan.resourceCalendars = [other];
    leaf.calendarId = other.id;
  }
  store.getState().applyProjectEdit({ ...plan, project, calendar, timeModel: MINUTE_MODEL_TIME_MODEL, ifcGlobalIds: initial.ifcGlobalIds });
  let edited = cloneDomain(snapshot(store));
  for (let i = 0; i < edits; i++) {
    const candidates = [...plannerEdits(edited, 2), ...ordinaryEdits(edited)].filter(edit => edit.kind !== 'niets' && !edit.notApplicable);
    const chosen = candidates[(seed + i * 19) % candidates.length];
    edited = await applyEdit(chosen, edited);
  }
  const prepared = await prepareSource(source);
  if (deferred) await saveDeferred(edited, source, prepared);
  else await save(edited, source, prepared);
}

const fingerprint = (error: unknown) => error instanceof MergeNeedsPhase2Error
  ? [...new Set(error.cases.map(item => item.kind))].sort().join(',')
  : error instanceof Error ? `${error.name}: ${error.message}` : String(error);

async function minimize(input: Sample, error: unknown, deadline: number): Promise<Sample> {
  const signature = fingerprint(error);
  let current = input;
  const candidates = () => [
    ...(current.tasks > 8 ? [{ ...current, tasks: Math.max(8, Math.floor(current.tasks / 2)) }, { ...current, tasks: current.tasks - 1 }] : []),
    ...(current.resources > 0 ? [{ ...current, resources: 0 }, { ...current, resources: current.resources - 1 }] : []),
    ...current.forms.map(form => ({ ...current, forms: current.forms.filter(candidate => candidate !== form) })),
    ...(current.edits > 0 ? [{ ...current, edits: current.edits - 1 }] : []),
  ];
  for (;;) {
    let smaller: Sample | undefined;
    for (const candidate of candidates()) {
      if (performance.now() > deadline) return current;
      try { await generated(candidate); }
      catch (failure) { if (fingerprint(failure) === signature) { smaller = candidate; break; } }
    }
    if (!smaller) return current;
    current = smaller;
  }
}

async function regressions(deadline: number) {
  let inspected = 0, rejected = 0;
  for (const [file, fixture] of legacyFixtures.entries()) {
    let bytes = new Uint8Array(readFileSync(new URL(fixture.path, import.meta.url)));
    let opened = await openForeign(bytes);
    if (!opened.ifcSource?.foreign) {
      bytes = withWall(bytes);
      opened = await openForeign(bytes);
    }
    assert(opened.ifcSource?.buildingModel);
    const prepared = await prepareSource(opened.ifcSource);
    const seen = new Map<EditKind, number>();
    const edits = [...plannerEdits(opened, 40), ...ordinaryEdits(opened)].filter(edit => {
      if (edit.notApplicable) return false;
      const ordinal = seen.get(edit.kind) ?? 0;
      seen.set(edit.kind, ordinal + 1);
      const selection = fixture.actions[edit.kind];
      return typeof selection === 'number' ? ordinal < selection : selection?.includes(ordinal);
    });
    assert.equal(edits.length, fixture.count, fixture.path);
    for (const [index, edit] of edits.entries()) {
      assert(performance.now() < deadline, 'Tijd voor de bekende IFC-opslaggevallen verstreken');
      if (process.env.OPS_IFC_ORACLE_LEGACY_SEED && process.env.OPS_IFC_ORACLE_LEGACY_SEED !== `${file}:${index}`) continue;
      reseed(804);
      try {
        await save(await applyEdit(edit, cloneDomain(opened)), opened.ifcSource, prepared);
        inspected++;
      } catch (error) {
        rejected++;
        console.error(`XX OPS_IFC_ORACLE_LEGACY_SEED=${file}:${index} ${edit.kind} ${edit.label}: ${fingerprint(error)} ${String(error)}`);
      }
    }
  }
  assert(inspected + rejected > 0, 'Geen bekend IFC-opslaggeval uitgevoerd');
  assert.equal(rejected, 0, `${rejected} bekende IFC-opslaggevallen geweigerd, ${inspected} geslaagd`);
  console.log(`OK bekende IFC-opslaggevallen: ${inspected}`);
}

assert(globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__, 'De IFC-opslagproef moet aanstaan');
const deadline = performance.now() + 1000 * Number(process.env.OPS_IFC_ORACLE_SECONDS ?? 60);
const replay = process.env.OPS_IFC_ORACLE_SEED;
if (replay) {
  const input = replay.startsWith('{') ? JSON.parse(replay) as Sample : sample(Number(replay));
  await generated(input);
  console.log(`OK IFC-opslaggeval ${JSON.stringify(input)}`);
} else {
  if (!process.env.OPS_IFC_ORACLE_LEGACY_SEED) {
    await generated({ seed: 804, model: models[0], tasks: 8, resources: 0, forms: [], edits: 1 }, true);
  }
  if (process.env.OPS_IFC_ORACLE_SKIP_LEGACY !== '1') await regressions(deadline);
  const count = process.env.OPS_IFC_ORACLE_LEGACY_SEED ? 0 : Number(process.env.OPS_IFC_ORACLE_CASES ?? 6);
  for (let n = 0; n < count; n++) {
    assert(performance.now() < deadline, `Tijd voor de IFC-opslagproef verstreken na ${n} van ${count} zaden`);
    const input = sample(804 + n);
    try { await generated(input); }
    catch (error) {
      console.error(`XX OPS_IFC_ORACLE_SEED='${JSON.stringify(input)}': ${String(error)}`);
      const minimum = await minimize(input, error, deadline);
      throw new Error(`IFC-opslagproef OPS_IFC_ORACLE_SEED='${JSON.stringify(minimum)}' (oorspronkelijk ${input.seed}): ${String(error)}`);
    }
  }
  console.log(`OK gegenereerde IFC-opslaggevallen: ${count}`);
}
checkVoltooid();
