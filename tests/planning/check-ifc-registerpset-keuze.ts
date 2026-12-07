import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDeterminism } from './ifcPariteitKern';
import { canon, cloneDomain, doubleMemberships, firstDiff, mergeProblems, openForeign, reopenPlain, shownAfterOpen, tryMerge, type Domain, type Opened } from './ifcMergeKern';
import { storeEdit } from './ifcAppRoute';
import { readIFC } from '@/services/ifc/ifcReader';
import { registerPsetKeys, writeIfcProjection } from '@/services/ifc/ifcWriter';
import { PSET_OWNER_KIND_BY_NAME } from '@/services/ifc/ifcPsets';
import { createCheckKit, checkVoltooid } from './checkKit';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reseed = installDeterminism();
const { eq, finish } = createCheckKit();
const enc = new TextEncoder();
const text = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const fixture = (name: string) => readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign', name), 'latin1');
const council = fixture('council/r8sol-zonder-lege-notitie-pset.ifc');
const eigen = fixture('eigen-plus-model.ifc');
const g = (tag: string) => `${tag}${'0'.repeat(22)}`.slice(0, 22);
const atEnd = (t: string, lines: readonly string[]) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`);
const after = (t: string, prefix: string, lines: readonly string[]) => {
  const at = t.indexOf(`\n${prefix}`);
  const end = t.indexOf('\n', at + 1);
  return `${t.slice(0, end + 1)}${lines.join('\n')}\n${t.slice(end + 1)}`;
};
const replace = (t: string, from: string, to: string) => {
  if (!t.includes(from)) throw new Error(`regel ontbreekt: ${from}`);
  return t.replace(from, to);
};
const lineOf = (t: string, id: number) => t.split('\n').find(l => l.startsWith(`#${id}=`))!;
const rename = (d: Domain) => { d.project.name = 'Eigen projectnaam'; };

async function saved(label: string, src: string, edit: (d: Domain) => Promise<Domain | void> | void, kept: readonly string[],
  check?: (reread: Opened, opened: Opened, out: string) => void): Promise<void> {
  const bytes = enc.encode(src);
  const opened = await openForeign(bytes);
  if (!opened.ifcSource?.foreign) { eq(`${label}: vreemd deel na openen`, false, true); return; }
  let d = cloneDomain(opened);
  const next = await edit(d);
  if (next) d = next;
  const r = await tryMerge(d, opened.ifcSource);
  if (!r.ok) { eq(`${label}: de merge schrijft`, r.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven'); return; }
  const out = r.bytes;
  eq(`${label}: invarianten`, mergeProblems(bytes, out, r.changes), []);
  eq(`${label}: geen nieuw dubbel lidmaatschap`, doubleMemberships(out).filter(k => !doubleMemberships(bytes).includes(k)), []);
  const lines = text(out).split('\n');
  eq(`${label}: elke regel van een ander precies één keer`, kept.filter(l => lines.filter(x => x === l).length !== 1), []);
  const reread = await openForeign(out);
  const want = canon(await shownAfterOpen(d), reseed);
  const got = canon(reread, reseed);
  const same = got === want || got === canon(await reopenPlain(d), reseed);
  eq(`${label}: heropenen geeft de planning van de planner${same ? '' : ` (${firstDiff(got, want)})`}`, same, true);
  check?.(reread, opened, text(out));
  const again = cloneDomain(reread);
  rename(again);
  again.project.name = 'Tweede ronde';
  const second = await tryMerge(again, reread.ifcSource!);
  eq(`${label}: tweede opslag`, second.ok ? 'geschreven' : second.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven');
}

{
  const label = '1 een eerdere OPS_ProjectSettings in een IfcPropertySetDefinitionSet';
  const props = [
    "#90011=IFCPROPERTYSINGLEVALUE('InternalProjectId',$,IFCTEXT('proj-mvp6ekykczhm1287'),$);",
    "#90012=IFCPROPERTYSINGLEVALUE('wbsAutoNumber',$,IFCBOOLEAN(.F.),$);",
    `#90013=IFCPROPERTYSET('${g('0Vroeg0instel')}',#6,'OPS_ProjectSettings',$,(#90011,#90012));`,
  ];
  const rel = `#90014=IFCRELDEFINESBYPROPERTIES('${g('0Vroeg0rel')}',#6,$,$,(#13),IFCPROPERTYSETDEFINITIONSET((#90013)));`;
  const base = replace(council, "#552=IFCPROPERTYSINGLEVALUE('wbsAutoNumber',$,IFCBOOLEAN(.T.),$);", "#552=IFCPROPERTYSINGLEVALUE('wbsAutoNumber',$,IFCBOOLEAN(.F.),$);");
  const src = atEnd(after(base, '#13=', props), [rel]);
  const opened = await openForeign(enc.encode(src));
  eq(`${label}: geopend met de opgeslagen instellingen`, [opened.project.wbsAutoNumber, opened.project.id], [false, 'proj-mvp6ekykczhm1287']);
  await saved(label, src, rename, [rel, lineOf(src, 559), lineOf(src, 560)], (reread) => {
    eq(`${label}: heropend met de instellingen`, [reread.project.name, reread.project.wbsAutoNumber, reread.project.id], ['Eigen projectnaam', false, 'proj-mvp6ekykczhm1287']);
  });
}

{
  const label = '2 een taak uit een gedeelde relatie met OPS_ProjectSettings wissen';
  const shared = "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13,#52),#559);";
  const src = replace(council, "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);", shared);
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(d.tasks.find(t => t.name === 'Set up site')!.id);
  }), ["#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);"], (reread) => {
    eq(`${label}: heropend zonder de taak`, [reread.project.name, reread.tasks.some(t => t.name === 'Set up site')], ['Eigen projectnaam', false]);
  });
}

{
  const vendor = "#90021=IFCPROPERTYSINGLEVALUE('VendorNote',$,IFCLABEL('van een ander'),$);";
  const withVendor = replace(council, "#559=IFCPROPERTYSET('1kIWLgiBA70hfWb_3wu1dL',#6,'OPS_ProjectSettings',$,(#551,#552,#553,#554,#555,#556,#557,#558));",
    "#559=IFCPROPERTYSET('1kIWLgiBA70hfWb_3wu1dL',#6,'OPS_ProjectSettings',$,(#551,#552,#553,#554,#555,#556,#557,#558,#90021));");
  const extra = `#90022=IFCRELDEFINESBYPROPERTIES('${g('0Ook0taak0rel')}',#6,$,$,(#52),#559);`;
  const shared = "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13,#52),#559);";
  const check = (label: string) => (reread: Opened, _opened: Opened, out: string) => {
    const pset = out.split('\n').find(l => l.startsWith('#559='));
    eq(`${label}: VendorNote hangt aan #559`, pset?.includes('#90021') && pset.includes("'1kIWLgiBA70hfWb_3wu1dL'"), true);
    eq(`${label}: heropend met de nieuwe naam`, reread.project.name, 'Eigen projectnaam');
  };
  const apart = atEnd(after(withVendor, '#558=', [vendor]), [extra]);
  await saved('3 een vreemd lid in een vaste OPS_ProjectSettings, met een aparte relatie naar een taak', apart, rename, [vendor, extra],
    check('3 aparte relatie'));
  const gedeeld = replace(after(withVendor, '#558=', [vendor]), "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);", shared);
  await saved('3 een vreemd lid in een vaste OPS_ProjectSettings, met een gedeelde relatie', gedeeld, rename, [vendor, shared],
    check('3 gedeelde relatie'));
}

{
  const shapes: [string, string, string, number][] = [
    ['4 taak #47 ook aan de kalenderpset #40', eigen, `#90031=IFCRELDEFINESBYPROPERTIES('${g('0Taak0kalender')}',#6,$,$,(#47),#40);`, 40],
    ['4 taak #47 ook aan de resourcepset #116', eigen, `#90031=IFCRELDEFINESBYPROPERTIES('${g('0Taak0resource')}',#6,$,$,(#47),#116);`, 116],
    ['4 project #13 ook aan de taakidentiteit #562', council, `#90031=IFCRELDEFINESBYPROPERTIES('${g('0Project0identiteit')}',#6,$,$,(#13),#562);`, 562],
  ];
  for (const [label, base, rel, pset] of shapes) {
    const src = atEnd(base, [rel]);
    const head = lineOf(src, pset).slice(0, lineOf(src, pset).indexOf(',') + 1);
    await saved(label, src, rename, [rel], (reread, _opened, out) => {
      eq(`${label}: de pset houdt haar id en GlobalId`, out.split('\n').filter(l => l.startsWith(head)).length, 1);
      eq(`${label}: heropend met de nieuwe naam`, reread.project.name, 'Eigen projectnaam');
    });
  }
}

{
  const label = '5 twee relaties van het project naar dezelfde OPS_ProjectSettings';
  const second = `#90041=IFCRELDEFINESBYPROPERTIES('${g('0Tweede0relatie')}',#6,$,$,(#13),#559);`;
  await saved(label, atEnd(council, [second]), rename, [second], (reread) => {
    eq(`${label}: heropend met de nieuwe naam`, reread.project.name, 'Eigen projectnaam');
  });
}

{
  const label = '6 twee OPS_Sequences op het schema';
  const set = (n: number, guid: string) => [
    `#${90050 + n * 3}=IFCPROPERTYSINGLEVALUE('P6StartAtPredecessorFinishBoundarySequenceGuids',$,IFCTEXT('["${guid}"]'),$);`,
    `#${90051 + n * 3}=IFCPROPERTYSET('${g(`0Volgorde${n}`)}',#6,'OPS_Sequences',$,(#${90050 + n * 3}));`,
    `#${90052 + n * 3}=IFCRELDEFINESBYPROPERTIES('${g(`0Volgorde${n}rel`)}',#6,$,$,(#43),#${90051 + n * 3});`,
  ];
  const one = atEnd(eigen, set(0, '3PojQSwT308F3rahVEzxwR'));
  const two = atEnd(eigen, [...set(0, '3PojQSwT308F3rahVEzxwR'), ...set(1, '0n9Hhhsz6Uz58GkQwaGPF3')]);
  const flags = (d: Domain) => d.sequences.filter(r => r.p6StartAtPredecessorFinishBoundary).length;
  eq(`${label}: één set: de vlag na openen`, flags(await openForeign(enc.encode(one))), 1);
  eq(`${label}: twee sets: de vlag van de eerste na openen`, flags(await openForeign(enc.encode(two))), 1);
  await saved(label, two, rename, set(1, '0n9Hhhsz6Uz58GkQwaGPF3'), (reread) => {
    eq(`${label}: heropend met de vlag`, flags(reread), 1);
  });
}

{
  const label = '7 de laatste baseline wissen terwijl een taak aan OPS_Baselines hangt';
  const rel = `#90071=IFCRELDEFINESBYPROPERTIES('${g('0Taak0baselines')}',#6,$,$,(#47),#322);`;
  const src = atEnd(eigen, [rel]);
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  }), [rel, lineOf(src, 322)], (reread) => {
    eq(`${label}: heropend zonder baselines`, [reread.project.name, reread.baselines?.length ?? 0], ['Eigen projectnaam', 0]);
  });
}

{
  const input = readIFC(readFileSync(join(ROOT, 'public/examples/showcase-appartementencomplex.ifc'), 'utf8'));
  const written = writeIfcProjection(input, new Date('2026-12-07T10:00:00Z'));
  const keyOf = new Map([...written.idMap].map(([key, id]) => [id, key]));
  const ownerId = (id: number) => {
    const key = keyOf.get(id) ?? '';
    if (key === '_calendar') return input.calendar.id;
    return /^(?:task|res|calendar)_(.+)$/.exec(key)?.[1];
  };
  const seen = new Set<string>();
  const wrong: string[] = [];
  for (const line of written.lines) {
    const rel = /^#(\d+)=IFCRELDEFINESBYPROPERTIES\('[^']*',#\d+,\$,\$,\(#(\d+)\),#(\d+)\);$/.exec(line);
    if (!rel) continue;
    const pset = written.lines.find(l => l.startsWith(`#${rel[3]}=IFCPROPERTYSET(`));
    const name = /^#\d+=IFCPROPERTYSET\('[^']*',#\d+,'([^']*)'/.exec(pset ?? '')?.[1] ?? '';
    if (!PSET_OWNER_KIND_BY_NAME.has(name) || (keyOf.get(Number(rel[3])) ?? '').startsWith('_carried_pset_')) continue;
    seen.add(name);
    const keys = registerPsetKeys(name, ownerId(Number(rel[2])));
    if (written.idMap.get(keys?.pset ?? '') !== Number(rel[3]) || written.idMap.get(keys?.rel ?? '') !== Number(rel[1])) wrong.push(`${name} ${keyOf.get(Number(rel[3]))}`);
  }
  eq('de sleutels van registerPsetKeys zijn die van de writer', wrong.slice(0, 5), []);
  eq('de sleutelproef ziet psets van elke soort eigenaar', ['OPS_Calendar', 'OPS_Resource', 'OPS_TaskIdentity', 'OPS_ProjectSettings', 'OPS_Baselines'].filter(n => !seen.has(n)), []);
}

finish('ifc-registerpset-keuze');
checkVoltooid();
