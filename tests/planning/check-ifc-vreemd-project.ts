import { installDeterminism } from './ifcPariteitKern';
import { canon, cloneDomain, doubleMemberships, firstDiff, mergeProblems, openForeign, openForeignRaw, reopenPlain, shownAfterOpen, tryMerge } from './ifcMergeKern';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VREEMD_PROJECT_VORMEN, VREEMDE_CREATED_AT, vreemdProject } from './vreemdProjectVormen';
import { readIFC } from '@/services/ifc/ifcReader';
import { classify, classOf } from '@/services/ifc/foreign/classify';
import { scanStep } from '@/services/ifc/foreign/stepScanner';
import { createCheckKit, checkVoltooid } from './checkKit';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reseed = installDeterminism();
const { eq, finish } = createCheckKit();
const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
const text = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const ZUIDAS_ID = 'proj-mvp6ekykczhm1287';
const structuur = (r: { customFieldDefs?: readonly { name: string }[]; activityCodeTypes?: readonly { name: string }[] }) =>
  [(r.customFieldDefs ?? []).map(f => f.name), (r.activityCodeTypes ?? []).map(t => t.name)];

for (const vorm of VREEMD_PROJECT_VORMEN) {
  const { label, src } = vorm;
  const bytes = latin1(src);
  const index = scanStep(bytes);
  const cls = classify(index);
  eq(`${label}: indeling kiest het eigen project`, index.id(cls.selection.project), String(vorm.eigen));
  const klassen: Record<string, string | undefined> = {};
  for (const id of Object.keys(vorm.klassen)) klassen[id] = classOf(cls, index.chunkOf(id));
  eq(`${label}: klassen`, klassen, vorm.klassen);

  const raw = await openForeignRaw(bytes);
  eq(`${label}: bytes-route leest het eigen project`, raw.project.name, vorm.naam);
  if (vorm.eigen === 13) {
    eq(`${label}: bytes-route leest de eigen instellingen`,
      [raw.project.id, raw.project.wbsAutoNumber, raw.project.createdAt === VREEMDE_CREATED_AT, raw.timeModel], [ZUIDAS_ID, true, false, 'MINUTES-1']);
    eq(`${label}: bytes-route leest geen velden of codes uit het sjabloon van een ander project`, structuur(raw), [[], []]);
  }
  if (vorm.vlagUit) {
    const plain = readIFC(src);
    eq(`${label}: vlag uit leest het eigen project en de eigen instellingen`,
      [plain.project.name, plain.project.id, plain.project.wbsAutoNumber, plain.project.createdAt === VREEMDE_CREATED_AT, plain.timeModel],
      [vorm.naam, ZUIDAS_ID, true, false, 'MINUTES-1']);
    eq(`${label}: vlag uit leest geen velden of codes uit het sjabloon van een ander project`, structuur(plain), [[], []]);
  }

  const opened = await openForeign(bytes);
  if (!opened.ifcSource?.foreign) { eq(`${label}: vreemd deel na openen`, false, true); continue; }
  eq(`${label}: de app toont het eigen project`, opened.project.name, vorm.naam);
  if (vorm.eigen === 13) eq(`${label}: de app toont geen velden of codes uit het sjabloon van een ander project`, structuur(opened), [[], []]);
  const d = cloneDomain(opened);
  d.project.name = 'Eigen projectnaam';
  const r = await tryMerge(d, opened.ifcSource);
  if (!r.ok) { eq(`${label}: opslaan schrijft`, r.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 4), 'geschreven'); continue; }
  const out = r.bytes;
  eq(`${label}: invarianten`, mergeProblems(bytes, out, r.changes), []);
  eq(`${label}: geen nieuw dubbel lidmaatschap`, doubleMemberships(out).filter(k => !doubleMemberships(bytes).includes(k)), []);
  const lines = text(out).split('\n');
  eq(`${label}: elke regel van het vreemde project precies één keer`, vorm.vreemd.filter(l => lines.filter(x => x === l).length !== 1), []);
  const reread = await openForeign(out);
  const want = canon(await shownAfterOpen(d), reseed);
  const got = canon(reread, reseed);
  const same = got === want || got === canon(await reopenPlain(d), reseed);
  eq(`${label}: heropenen geeft de planning van de planner${same ? '' : ` (${firstDiff(got, want)})`}`, same, true);
  eq(`${label}: heropend met de nieuwe naam`, reread.project.name, 'Eigen projectnaam');
  const again = cloneDomain(reread);
  again.project.name = 'Tweede ronde';
  const second = await tryMerge(again, reread.ifcSource!);
  eq(`${label}: tweede opslag`, second.ok ? 'geschreven' : second.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 4), 'geschreven');
  if (second.ok) {
    const secondLines = text(second.bytes).split('\n');
    eq(`${label}: tweede opslag houdt het vreemde project`, vorm.vreemd.filter(l => secondLines.filter(x => x === l).length !== 1), []);
  }
}

{
  const label = 'XER-bronarchief aan het eigen project, vreemd project ervóór';
  const archief = readFileSync(join(ROOT, 'tests/planning/fixtures/xer-archief-herschreven.ifc'), 'latin1');
  const met = archief.replace('\n#13=', `\n${vreemdProject(90001, 'Unrelated title', '$').join('\n')}\n#13=`);
  const zonder = readIFC(archief);
  const plain = readIFC(met);
  eq(`${label}: vlag uit leest het archief zoals zonder vreemd project`,
    [plain.project.name, plain.xerArchiveIssue?.code, JSON.stringify(plain.xerSourceArchive) === JSON.stringify(zonder.xerSourceArchive), plain.xerSourceProjectId],
    [zonder.project.name, zonder.xerArchiveIssue?.code, true, zonder.xerSourceProjectId]);
  const raw = await openForeignRaw(latin1(met));
  eq(`${label}: bytes-route leest het archief zoals zonder vreemd project`,
    [raw.project.name, JSON.stringify(raw.xerSourceArchive) === JSON.stringify(zonder.xerSourceArchive), raw.xerSourceProjectId],
    [zonder.project.name, true, zonder.xerSourceProjectId]);
}

finish('ifc-vreemd-project');
checkVoltooid();
