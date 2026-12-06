import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { proofCanWrite, proofCanWritePlanning, taskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import { handleIfcSaveRequest, outputFromResult, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { MINUTE_MODEL_TIME_MODEL } from '@/services/ifc/ifcConstants';
import { checkVoltooid } from './checkKit';
import { openInStore } from './ifcAppRoute';
import { withWall } from './ifcEigenKern';
import { applyEdit, cloneDomain, EditNotAppliedError, openForeign, ordinaryEdits, plannerEdits, type Domain, type EditKind } from './ifcMergeKern';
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
    id: 2, bindOpening: { document, source, opening: 1 },
  }, mirrors);
  assert('openingProof' in ready.response);
  const opened = mirrors.sourceScans.get(document);
  assert(opened);
  return { mirrors, opened };
}

type SavedFirst = PreparedIfcWrite & { readonly candidate?: RenameIndex };

async function save(input: Domain, source: IfcSource, prepared: Awaited<ReturnType<typeof prepareSource>>,
  proof: 'full' | 'any' = 'full'): Promise<SavedFirst> {
  const { mirrors, opened } = prepared;
  mirrors.sourceScans.set(document, opened);
  const job = { kind: 'merge', document, source, input: { ...input, writeMode: 'merge' }, checkRename: true, keepRenameCandidate: true } as const;
  const { response } = await handleIfcSaveRequest({ id: 3, job }, mirrors);
  if ('error' in response) {
    const cases = (response.error.data as { cases?: MergeNeedsPhase2Error['cases'] } | undefined)?.cases;
    if (response.error.type === 'MergeNeedsPhase2Error' && cases) throw new MergeNeedsPhase2Error(cases);
    throw new Error(`${response.error.type}: ${response.error.message}`);
  }
  assert('result' in response && response.result.kind === 'merge');
  if (proof === 'full') assert.equal(response.result.prepared.source.renameProof?.checked, 'full');
  const output = outputFromResult(job, response.result);
  assert('prepared' in output && output.prepared);
  return { ...output.prepared, candidate: response.result.candidate };
}

let secondRequest = 100;
const secondOutcomes = new Map<string, number>();

async function provenSecondSave(label: string, first: SavedFirst, next: Domain, mirrors: WorkerMirrors): Promise<string> {
  const { candidate, source } = first;
  const opened = source.opened;
  console.log(`TWEEDE-START ${label}`);
  const outcome = await (async () => {
    if (!candidate || !opened) return 'geen-bewijs';
    const input = { ...next, writeMode: 'merge' as const };
    const intent = taskSaveIntent(opened, input);
    const identity = { document, source, index: candidate, keepRenameCandidate: true as const };
    const ask = async (body: Record<string, unknown>) =>
      (await handleIfcSaveRequest({ id: ++secondRequest, ...body } as Parameters<typeof handleIfcSaveRequest>[0], mirrors)).response;
    let response = intent && proofCanWrite(intent, candidate) ? await ask(intent.kind === 'rename' ? { rename: { ...identity, edit: intent.edit } }
      : intent.kind === 'task-time' ? { taskTimes: { ...identity, edits: intent.edits } }
        : intent.kind === 'task-structure' ? { taskStructure: { ...identity, edit: intent.edit } }
          : intent.kind === 'relations' ? { relations: { ...identity, edit: intent.edit } }
            : intent.kind === 'resources' ? { resources: { ...identity, edit: intent.edit } }
              : intent.kind === 'calendars' ? { calendars: { ...identity, edit: intent.edit } }
                : { projectSettings: { ...identity, edit: intent.edit } }) : undefined;
    let kind: string | undefined = intent?.kind;
    if ((!response || !('result' in response)) && carriesPlanningStamp(source.bytes) && proofCanWritePlanning(candidate)) {
      response = await ask({ planning: { ...identity, input } });
      kind = 'planning';
    }
    if (response && 'error' in response) {
      throw new Error(`Bewezen tweede opslag (${label}, ${kind}) geweigerd door de opslagproef: ${response.error.type}: ${response.error.message} ${JSON.stringify(response.error.data)}`);
    }
    if (response && 'result' in response) return `bewezen:${kind}`;
    return intent ? `afgewezen:${intent.kind}` : 'geen-intentie';
  })();
  secondOutcomes.set(outcome, (secondOutcomes.get(outcome) ?? 0) + 1);
  console.log(`TWEEDE ${label} ${outcome}`);
  return outcome;
}

function secondEdits(d: Domain, seed: number, count: number) {
  const candidates = [...plannerEdits(d, 2), ...ordinaryEdits(d)].filter(edit => edit.kind !== 'niets' && !edit.notApplicable);
  const kinds = [...new Set(candidates.map(edit => edit.kind))];
  return Array.from({ length: Math.min(count, kinds.length) }, (_, i) => {
    const kind = kinds[(seed + i) % kinds.length];
    const same = candidates.filter(edit => edit.kind === kind);
    return same[(seed + i) % same.length];
  });
}

async function secondSaves(label: string, first: SavedFirst, written: Domain, seed: number, count: number,
  prepared: Awaited<ReturnType<typeof prepareSource>>) {
  for (const edit of secondEdits(written, seed, count)) {
    let next: Domain;
    try { next = await applyEdit(edit, cloneDomain(written)); }
    catch (error) { if (error instanceof EditNotAppliedError) continue; throw error; }
    await provenSecondSave(`${label}:${edit.kind}:${edit.label}`, first, next, prepared.mirrors);
  }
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
  else {
    const first = await save(edited, source, prepared);
    await secondSaves(`zaad:${seed}`, first, edited, seed, Number(process.env.OPS_IFC_ORACLE_SECOND ?? 1), prepared);
  }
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
        const edited = await applyEdit(edit, cloneDomain(opened));
        const first = await save(edited, opened.ifcSource, prepared);
        if (process.env.OPS_IFC_ORACLE_SECOND_LEGACY === '1') await secondSaves(`bekend:${file}:${index}`, first, edited, index, 2, prepared);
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

async function corpus(deadline: number) {
  const root = new URL('../fixtures/ifc-foreign/', import.meta.url);
  const files = [
    ...readdirSync(root).filter(name => name.endsWith('.ifc')).map(name => new URL(name, root)),
    ...readdirSync(new URL('council/', root)).filter(name => name.endsWith('.ifc')).map(name => new URL(`council/${name}`, root)),
    ...readdirSync(new URL('./fixtures/oude-tags/', import.meta.url)).filter(name => name.endsWith('.ifc'))
      .map(name => new URL(`./fixtures/oude-tags/${name}`, import.meta.url)),
    ...readdirSync(new URL('./fixtures/', import.meta.url)).filter(name => name.endsWith('.ifc')).map(name => new URL(`./fixtures/${name}`, import.meta.url)),
    ...readdirSync(new URL('../../public/examples/', import.meta.url)).filter(name => name.endsWith('.ifc'))
      .map(name => new URL(`../../public/examples/${name}`, import.meta.url)),
  ];
  let firsts = 0, skipped = 0;
  for (const url of files) {
    const name = url.pathname.split('/').slice(-2).join('/');
    let bytes = new Uint8Array(readFileSync(url));
    let opened;
    try {
      opened = await openForeign(bytes);
      if (!opened.ifcSource?.foreign) {
        bytes = withWall(bytes);
        opened = await openForeign(bytes);
      }
    } catch { skipped++; continue; }
    if (!opened.ifcSource?.foreign) { skipped++; continue; }
    const prepared = await prepareSource(opened.ifcSource);
    const seen = new Set<EditKind>();
    for (const edit of [...plannerEdits(opened, 3), ...ordinaryEdits(opened)]) {
      if (edit.kind === 'niets' || edit.notApplicable || seen.has(edit.kind)) continue;
      assert(performance.now() < deadline, 'Tijd voor de tweede opslag over het corpus verstreken');
      seen.add(edit.kind);
      reseed(804);
      let edited: Domain, first: SavedFirst;
      try {
        edited = await applyEdit(edit, cloneDomain(opened));
        first = await save(edited, opened.ifcSource, prepared, 'any');
      } catch (error) {
        if (error instanceof EditNotAppliedError || error instanceof MergeNeedsPhase2Error) continue;
        throw new Error(`Corpus ${name} ${edit.kind}: ${String(error)}`);
      }
      firsts++;
      await secondSaves(`corpus:${name}:${edit.kind}`, first, edited, firsts, Number(process.env.OPS_IFC_ORACLE_CORPUS_SECOND ?? 4), prepared);
    }
  }
  console.log(`OK tweede opslag over het corpus: ${firsts} eerste opslagen, ${skipped} bestanden zonder vreemd deel of onleesbaar`);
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
  if (process.env.OPS_IFC_ORACLE_CORPUS === '1') await corpus(deadline);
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
  console.log(`OK bewezen tweede opslagen: ${JSON.stringify(Object.fromEntries([...secondOutcomes].sort()))}`);
}
checkVoltooid();
