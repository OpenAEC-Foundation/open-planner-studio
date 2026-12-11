import { installDeterminism } from './ifcPariteitKern';
import { canon, cloneDomain, doubleMemberships, firstDiff, mergeProblems, openForeign, openForeignRaw, reopenPlain, shownAfterOpen, tryMerge } from './ifcMergeKern';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TWEE_GELIJKE_PROJECTEN, TWEEDE_DATASECTIE, VOORLOOPNULLEN, VREEMD_PROJECT_VORMEN, VREEMDE_CREATED_AT, ZUIDAS_ZONDER_DATUMS, atEnd, before, g, replace,
  vreemdProject,
} from './vreemdProjectVormen';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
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

const openOfFout = async (bytes: Uint8Array): Promise<Awaited<ReturnType<typeof openForeign>> | string> => {
  try { return await openForeign(bytes); } catch (e) { return e instanceof Error ? e.message : String(e); }
};
const kaalVreemd = `#90701=IFCPROJECT('${g('0P90701')}',$,'Ander project',$,$,$,$,$,$);`;
const regelsVan = (src: string, ids: readonly number[]) => ids.map(id => src.split('\n').find(l => l.startsWith(`#${id}=`))!);
const eenKeer = (out: Uint8Array, regels: readonly string[]) => {
  const lines = text(out).split('\n');
  return regels.filter(l => lines.filter(x => x === l).length !== 1);
};
const notitie = (tekst: string) => `IFCTEXT('${JSON.stringify([{ id: 'n1', text: tekst, done: false }]).replace(/'/g, "''")}')`;
const taakNotities = (d: { tasks: readonly { name: string; notes?: readonly { text: string }[] }[] }) =>
  d.tasks.find(t => t.name === 'Set up site')?.notes?.map(n => n.text) ?? [];

const weigering = (r: Awaited<ReturnType<typeof tryMerge>> | undefined) =>
  r === undefined ? 'geen bron' : r.ok ? 'geschreven' : [...new Set(r.error.cases.map(c => c.kind))];

for (const [vorm, src] of [
  ['aparte relatie', before(ZUIDAS_ZONDER_DATUMS, '#13=', [kaalVreemd, `#90702=IFCRELDEFINESBYPROPERTIES('${g('0R90702')}',$,$,$,(#90701),#559);`])],
  ['één relatie met beide projecten', before(replace(ZUIDAS_ZONDER_DATUMS, ',$,$,(#13),#559);', ',$,$,(#13,#90701),#559);'), '#13=', [kaalVreemd])],
] as const) {
  const label = `projectinstellingen gedeeld met een ander project, ${vorm}`;
  const bytes = latin1(src);
  const opened = await openForeign(bytes);
  eq(`${label}: de app leest de eigen instellingen`, [opened.project.name, opened.project.wbsAutoNumber], ['Zuidas Office Building', true]);
  const instelling = cloneDomain(opened);
  instelling.project.wbsAutoNumber = false;
  eq(`${label}: een andere instelling weigert, want het andere project deelt de set`,
    weigering(opened.ifcSource ? await tryMerge(instelling, opened.ifcSource) : undefined), ['meer-projecten']);
  const naam = cloneDomain(opened);
  naam.project.name = 'Eigen projectnaam';
  eq(`${label}: een andere naam weigert ook, want de writer schrijft de set dan opnieuw`,
    weigering(opened.ifcSource ? await tryMerge(naam, opened.ifcSource) : undefined), ['meer-projecten']);
}

{
  const label = 'notities van een taak gedeeld met een ander project via een aparte relatie';
  const src = before(ZUIDAS_ZONDER_DATUMS, '#13=', [kaalVreemd,
    `#90711=IFCPROPERTYSINGLEVALUE('Notes',$,${notitie('oud')},$);`,
    `#90712=IFCPROPERTYSET('${g('0S90712')}',#6,'OPS_TaskNotes',$,(#90711));`,
    `#90713=IFCRELDEFINESBYPROPERTIES('${g('0R90713')}',#6,$,$,(#52),#90712);`,
    `#90714=IFCRELDEFINESBYPROPERTIES('${g('0R90714')}',$,$,$,(#90701),#90712);`]);
  const bytes = latin1(src);
  const opened = await openForeign(bytes);
  eq(`${label}: de app leest de notitie`, taakNotities(opened), ['oud']);
  const notitieAnders = cloneDomain(opened);
  notitieAnders.tasks.find(t => t.name === 'Set up site')!.notes = [{ id: 'n1', text: 'nieuw', done: false }];
  eq(`${label}: een andere notitie weigert, want het andere project deelt de set`,
    weigering(opened.ifcSource ? await tryMerge(notitieAnders, opened.ifcSource) : undefined), ['meer-projecten']);
  const naam = cloneDomain(opened);
  naam.tasks.find(t => t.name === 'Set up site')!.name = 'Bouwplaats inrichten';
  const r = opened.ifcSource ? await tryMerge(naam, opened.ifcSource) : undefined;
  if (!r?.ok) eq(`${label}: een andere taaknaam schrijft`, weigering(r), 'geschreven');
  else {
    eq(`${label}: invarianten`, mergeProblems(bytes, r.bytes, r.changes), []);
    eq(`${label}: de gedeelde set blijft bytegelijk`, eenKeer(r.bytes, regelsVan(src, [90711, 90712, 90714])), []);
    const reread = await openForeign(r.bytes);
    eq(`${label}: heropend met de nieuwe naam en de notitie`,
      [reread.tasks.some(t => t.name === 'Bouwplaats inrichten'), reread.tasks.find(t => t.name === 'Bouwplaats inrichten')?.notes?.map(n => n.text)], [true, ['oud']]);
  }
}

{
  const label = 'notities van een taak in één relatie met een ander project, vlag uit';
  const src = atEnd(ZUIDAS_ZONDER_DATUMS, [kaalVreemd,
    `#90721=IFCPROPERTYSINGLEVALUE('Notes',$,${notitie('blijft')},$);`,
    `#90722=IFCPROPERTYSET('${g('0S90722')}',#6,'OPS_TaskNotes',$,(#90721));`,
    `#90723=IFCRELDEFINESBYPROPERTIES('${g('0R90723')}',#6,$,$,(#52,#90701),#90722);`]);
  eq(`${label}: de lezer leest de notitie`, taakNotities(readIFC(src)), ['blijft']);
  eq(`${label}: de bytes-route leest de notitie`, taakNotities(await openForeignRaw(latin1(src))), ['blijft']);
  const plain = readIFC(src);
  const herlezen = readIFC(writeIFC(plain));
  eq(`${label}: lezen, schrijven en lezen houdt de notitie`, taakNotities(herlezen), ['blijft']);
}

{
  const label = 'project-id met voorloopnullen en een los vreemd adres';
  const src = VOORLOOPNULLEN;
  const bytes = latin1(src);
  eq(`${label}: indeling kiest het project`, scanStep(bytes).id(classify(scanStep(bytes)).selection.project), '13');
  const opened = await openOfFout(bytes);
  eq(`${label}: geopend met een bron`, typeof opened === 'string' ? opened : [opened.project.name, opened.ifcSource?.foreign !== undefined], ['Zuidas Office Building', true]);
  if (typeof opened !== 'string' && opened.ifcSource) {
    const d = cloneDomain(opened);
    d.project.name = 'Eigen projectnaam';
    const r = await tryMerge(d, opened.ifcSource);
    eq(`${label}: opslaan schrijft`, r.ok ? 'geschreven' : r.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 4), 'geschreven');
    if (r.ok) eq(`${label}: heropend met de nieuwe naam`, (await openForeign(r.bytes)).project.name, 'Eigen projectnaam');
  }
}

{
  const label = 'tweede datasectie met een project dat het werkplan verklaart';
  const src = TWEEDE_DATASECTIE;
  const bytes = latin1(src);
  eq(`${label}: indeling kiest het project uit de sectie van de lezer`, scanStep(bytes).id(classify(scanStep(bytes)).selection.project), '13');
  const opened = await openOfFout(bytes);
  eq(`${label}: de app toont het eigen project`, typeof opened === 'string' ? opened : [opened.project.name, opened.project.id], ['Zuidas Office Building', ZUIDAS_ID]);
  if (typeof opened !== 'string' && opened.ifcSource) {
    const d = cloneDomain(opened);
    d.project.name = 'Eigen projectnaam';
    const r = await tryMerge(d, opened.ifcSource);
    eq(`${label}: opslaan schrijft`, r.ok ? 'geschreven' : r.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 4), 'geschreven');
    if (r.ok) eq(`${label}: heropend met de nieuwe naam`, (await openForeign(r.bytes)).project.name, 'Eigen projectnaam');
  }
}

{
  const label = 'twee projecten met de owner history van het werkplan';
  const bytes = latin1(TWEE_GELIJKE_PROJECTEN);
  const opened = await openForeign(bytes);
  eq(`${label}: de app toont het eerste, zoals main`, opened.project.name, 'Tweede eigen titel');
  const d = cloneDomain(opened);
  d.project.description = 'gewijzigd';
  const r = opened.ifcSource ? await tryMerge(d, opened.ifcSource) : undefined;
  eq(`${label}: opslaan weigert met een reden`, r && !r.ok ? [...new Set(r.error.cases.map(c => c.kind))] : 'geschreven', ['meer-projecten']);
}

{
  const label = 'veel losse projecten';
  const met = (n: number) => atEnd(ZUIDAS_ZONDER_DATUMS,
    Array.from({ length: n }, (_, k) => `#${200001 + k}=IFCPROJECT('${g(`0L${k}`)}',$,'Los ${k}',$,$,$,$,$,$);`));
  const cpu = (src: string) => {
    const times: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = process.cpuUsage();
      readIFC(src);
      const t = process.cpuUsage(t0);
      times.push(t.user + t.system);
    }
    return times.sort((a, b) => a - b)[1];
  };
  const klein = met(16000), groot = met(32000);
  cpu(klein);
  const verhouding = cpu(groot) / cpu(klein);
  eq(`${label}: lezen groeit lineair (32000 tegen 16000 projecten: ${verhouding.toFixed(2)}×)`, verhouding < 3, true);
}

finish('ifc-vreemd-project');
checkVoltooid();
