import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDeterminism } from './ifcPariteitKern';
import { canon, cloneDomain, doubleMemberships, firstDiff, mergeProblems, openForeign, reopenPlain, shownAfterOpen, tryMerge, type Domain, type Opened } from './ifcMergeKern';
import { storeEdit } from './ifcAppRoute';
import { desktopRoute } from './ifcDetachedRoute';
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
const atEnd = (t: string, lines: readonly string[]) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, () => `${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`);
const after = (t: string, prefix: string, lines: readonly string[]) => {
  const at = t.indexOf(`\n${prefix}`);
  const end = t.indexOf('\n', at + 1);
  return `${t.slice(0, end + 1)}${lines.join('\n')}\n${t.slice(end + 1)}`;
};
const replace = (t: string, from: string, to: string) => {
  if (!t.includes(from)) throw new Error(`regel ontbreekt: ${from}`);
  return t.replace(from, () => to);
};
const lineOf = (t: string, id: number) => t.split('\n').find(l => l.startsWith(`#${id}=`))!;
type Kept = string | { readonly adopted: string };
const adopted = (line: string): Kept => ({ adopted: line });
const writerHistory = (out: string) => /^#\d+=IFCTASK\('[^']*',(#\d+),/m.exec(out)?.[1] ?? '?';
const keptLine = (kept: Kept, out: string) => typeof kept === 'string' ? kept
  : kept.adopted.replace(/^(#\d+=IFC\w+\('[^']*',)#\d+,/, (_, head: string) => `${head}${writerHistory(out)},`);
const rename = (d: Domain) => { d.project.name = 'Eigen projectnaam'; };

async function saved(label: string, src: string, edit: (d: Domain) => Promise<Domain | void> | void, kept: readonly Kept[],
  check?: (reread: Opened, opened: Opened, out: string) => void): Promise<void> {
  await savedOnce(label, src, edit, kept, check).catch((error: unknown) => eq(`${label}: zonder fout`, (error as Error).message, ''));
}

async function savedOnce(label: string, src: string, edit: (d: Domain) => Promise<Domain | void> | void, kept: readonly Kept[],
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
  eq(`${label}: elke regel van een ander precies één keer`, kept.map(l => keptLine(l, text(out))).filter(l => lines.filter(x => x === l).length !== 1), []);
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
  }), [adopted("#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);")], (reread) => {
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
  const label = '8 een nieuwe baseline na een losgelaten OPS_Baselines aan een taak';
  const rel = `#90081=IFCRELDEFINESBYPROPERTIES('${g('0Taak0baselines')}',#6,$,$,(#47),#322);`;
  const src = atEnd(eigen, [rel]);
  const opened = await openForeign(enc.encode(src));
  const first = await tryMerge(await storeEdit(cloneDomain(opened), s => {
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  }), opened.ifcSource!);
  eq(`${label}: eerste opslag`, first.ok ? 'geschreven' : first.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven');
  if (first.ok) {
    const reread = await openForeign(first.bytes);
    const next = await storeEdit(cloneDomain(reread), s => { s.saveBaseline('Nieuwe baseline'); });
    const second = await tryMerge(next, reread.ifcSource!);
    eq(`${label}: tweede opslag`, second.ok ? 'geschreven' : second.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven');
    if (second.ok) {
      const out = text(second.bytes);
      const guids = [...out.matchAll(/^#\d+=IFC\w+\('([^']{22})'/gm)].map(m => m[1]);
      eq(`${label}: elke GlobalId één keer`, guids.filter((x, k) => guids.indexOf(x) !== k), []);
      eq(`${label}: de vreemde set blijft`, out.split('\n').filter(l => l === lineOf(src, 322)).length, 1);
      const again = await openForeign(second.bytes);
      eq(`${label}: heropend met de nieuwe baseline`, (again.baselines ?? []).map(b => b.name), ['Nieuwe baseline']);
    }
  }
}

{
  const label = '9 twee gedeelde relaties naar OPS_ProjectSettings, de taak gewist';
  const shared = (id: number, guid: string, related: string) => `#${id}=IFCRELDEFINESBYPROPERTIES('${guid}',#6,$,$,(${related}),#559);`;
  const src = atEnd(replace(council, shared(560, '0g$VWXuTfHyRWZTqguuCOL', '#13'), shared(560, '0g$VWXuTfHyRWZTqguuCOL', '#13,#52')),
    [shared(90091, g('0Tweede0gedeeld'), '#13,#52')]);
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(d.tasks.find(t => t.name === 'Set up site')!.id);
  }), [adopted(shared(560, '0g$VWXuTfHyRWZTqguuCOL', '#13')), shared(90091, g('0Tweede0gedeeld'), '#13')], (reread) => {
    eq(`${label}: heropend zonder de taak`, [reread.project.name, reread.tasks.some(t => t.name === 'Set up site')], ['Eigen projectnaam', false]);
  });
}

{
  const label = '10 een gedeelde relatie met naam en omschrijving, de taak gewist';
  const rel = (related: string) => `#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,'Koppeling','Van een ander',(${related}),#559);`;
  const src = replace(council, "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);", rel('#13,#52'));
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(d.tasks.find(t => t.name === 'Set up site')!.id);
  }), [adopted(rel('#13'))], (reread) => {
    eq(`${label}: heropend zonder de taak`, [reread.project.name, reread.tasks.some(t => t.name === 'Set up site')], ['Eigen projectnaam', false]);
  });
}

{
  const label = '11 de laatste baseline wissen met een tweede relatie van het schema naar OPS_Baselines';
  const rel = `#90111=IFCRELDEFINESBYPROPERTIES('${g('0Schema0baselines')}',#6,$,$,(#43),#322);`;
  await saved(label, atEnd(eigen, [rel]), (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  }), [], (reread, _opened, out) => {
    eq(`${label}: heropend zonder baselines`, [reread.project.name, reread.baselines?.length ?? 0], ['Eigen projectnaam', 0]);
    eq(`${label}: de baselinegegevens zijn weg`, out.split('\n').filter(l => /^#(319|320|321|322|90111)=/.test(l)), []);
  });
  const shared = (related: string) => `#90112=IFCRELDEFINESBYPROPERTIES('${g('0Gedeeld0baselines')}',#6,$,$,(${related}),#322);`;
  const src = atEnd(eigen, [shared('#43,#47')]);
  await saved(`${label}, gedeeld met een taak`, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  }), [shared('#47'), lineOf(src, 322)], (reread) => {
    eq(`${label}, gedeeld met een taak: heropend zonder baselines`, reread.baselines?.length ?? 0, 0);
  });
}

{
  const label = '12 een taak en de laatste baseline wissen terwijl die taak aan OPS_Baselines hangt';
  const rel = `#90121=IFCRELDEFINESBYPROPERTIES('${g('0Taak0baselines')}',#6,$,$,(#51),#322);`;
  await saved(label, atEnd(eigen, [rel]), (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(d.tasks.find(t => t.name === 'Set up site')!.id);
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  }), [], (reread, _opened, out) => {
    eq(`${label}: heropend zonder taak en baselines`, [reread.tasks.some(t => t.name === 'Set up site'), reread.baselines?.length ?? 0], [false, 0]);
    eq(`${label}: de baselinegegevens zijn weg`, out.split('\n').filter(l => /^#(319|320|321|322|90121)=/.test(l)), []);
  });
}

{
  const label = '13 een STEP-commentaar vóór de kalenderpset in haar relatie';
  const src = replace(eigen, "#41=IFCRELDEFINESBYPROPERTIES('2EGdQpeHVqDZMJewwgwnUd',#6,$,$,(#38),#40);",
    "#41=IFCRELDEFINESBYPROPERTIES('2EGdQpeHVqDZMJewwgwnUd',#6,$,$,(#38), /* legal comment */#40);");
  await saved(label, src, (d) => storeEdit(d, s => { s.updateCalendar(s.calendar.id, { workStartHour: 9, hoursPerDay: 7 }); }), [], (reread) => {
    eq(`${label}: heropend met de nieuwe kalender`, [reread.calendar.workStartHour, reread.calendar.hoursPerDay], [9, 7]);
  });
}

{
  const wipe = (d: Domain) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    for (const b of [...s.baselines]) s.deleteBaseline(b.id);
  });
  const gone = (label: string) => (reread: Opened, _opened: Opened, out: string) => {
    eq(`${label}: heropend zonder baselines`, [reread.project.name, reread.baselines?.length ?? 0], ['Eigen projectnaam', 0]);
    eq(`${label}: de baselinegegevens zijn weg uit het schema`, out.split('\n').some(l => l.includes("'OPS_Baselines'") && /^#323=/.test(l)), false);
  };
  {
    const label = '14 de laatste baseline wissen met aparte relaties van schema en taak naar OPS_Baselines';
    const schema = `#90141=IFCRELDEFINESBYPROPERTIES('${g('0Schema0baselines')}',#6,$,$,(#43),#322);`;
    const task = `#90142=IFCRELDEFINESBYPROPERTIES('${g('0Taak0baselines')}',#6,$,$,(#47),#322);`;
    const src = atEnd(eigen, [schema, task]);
    await saved(label, src, wipe, [task, lineOf(src, 322)], (reread, opened, out) => {
      gone(label)(reread, opened, out);
      eq(`${label}: de relaties van het schema zijn weg`, out.split('\n').filter(l => /^#(323|90141)=/.test(l)), []);
    });
  }
  {
    const label = '15 de laatste baseline wissen met een IfcPropertySetDefinitionSet van OPS_Baselines en de kalenderpset aan het schema';
    const rel = (sets: string) => `#90151=IFCRELDEFINESBYPROPERTIES('${g('0Schema0setdef')}',#6,$,$,(#43),IFCPROPERTYSETDEFINITIONSET((${sets})));`;
    const src = atEnd(eigen, [rel('#322,#40')]);
    await saved(label, src, wipe, [rel('#40')], (reread, opened, out) => {
      gone(label)(reread, opened, out);
      eq(`${label}: de baselinegegevens zijn weg`, out.split('\n').filter(l => /^#(319|320|321|322|323)=/.test(l)), []);
    });
  }
  {
    const label = '16 een nieuwe baseline nadat de GlobalId van de eigen relatie naar een taakrelatie verhuisde';
    const own = "#323=IFCRELDEFINESBYPROPERTIES('1zZxOkei4KLh9Y2N3Upoj$',#6,$,$,(#43),#322);";
    const task = "#90161=IFCRELDEFINESBYPROPERTIES('1zZxOkei4KLh9Y2N3Upoj$',#6,$,$,(#47),#322);";
    const src = atEnd(replace(eigen, own, `#323=IFCRELDEFINESBYPROPERTIES('${g('0Nieuw0eigen0rel')}',#6,$,$,(#43),#322);`), [task]);
    const opened = await openForeign(enc.encode(src)).catch((error: unknown) => { eq(`${label}: geopend`, (error as Error).message, ''); });
    const first = opened ? await tryMerge(await wipe(cloneDomain(opened)), opened.ifcSource!) : undefined;
    if (first) eq(`${label}: eerste opslag`, first.ok ? 'geschreven' : first.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven');
    if (first?.ok) {
      const reread = await openForeign(first.bytes);
      eq(`${label}: heropend zonder baselines`, reread.baselines?.length ?? 0, 0);
      const next = await storeEdit(cloneDomain(reread), s => { s.saveBaseline('Nieuwe baseline'); });
      const second = await tryMerge(next, reread.ifcSource!);
      eq(`${label}: tweede opslag`, second.ok ? 'geschreven' : second.error.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3), 'geschreven');
      if (second.ok) {
        const out = text(second.bytes);
        const guids = [...out.matchAll(/^#\d+=IFC\w+\('([^']{22})'/gm)].map(m => m[1]);
        eq(`${label}: elke GlobalId één keer`, guids.filter((x, k) => guids.indexOf(x) !== k), []);
        eq(`${label}: de taakrelatie blijft`, out.split('\n').filter(l => l === task).length, 1);
        const again = await openForeign(second.bytes);
        eq(`${label}: heropend met de nieuwe baseline`, (again.baselines ?? []).map(b => b.name), ['Nieuwe baseline']);
      }
    }
  }
  {
    const label = '17 de laatste baseline wissen met een vreemd lid in OPS_Baselines en een gedeelde relatie met een taak';
    const vendor = "#90171=IFCPROPERTYSINGLEVALUE('VendorNote',$,IFCLABEL('van een ander'),$);";
    const shared = (related: string) => `#90172=IFCRELDEFINESBYPROPERTIES('${g('0Gedeeld0baselines')}',#6,$,$,(${related}),#322);`;
    const base = replace(eigen, "#322=IFCPROPERTYSET('3g2zSB_eMDC7XrKK4BoXvn',#6,'OPS_Baselines',$,(#319,#320,#321));",
      "#322=IFCPROPERTYSET('3g2zSB_eMDC7XrKK4BoXvn',#6,'OPS_Baselines',$,(#319,#320,#321,#90171));");
    const src = atEnd(after(base, '#321=', [vendor]), [shared('#43,#47')]);
    await saved(label, src, wipe, [vendor, shared('#47'), lineOf(src, 322)], gone(label));
  }
}

{
  const toewijzing = fixture('council/r7sol-vreemd-lid-bij-toewijzing.ifc');
  const notitie = fixture('council/r7sol-vreemd-lid-bij-notitie.ifc');
  const note = JSON.stringify([{ id: 'n1', text: 'Bouwhek plaatsen', done: false }]);
  const shared = (t: string) => replace(replace(t, '$,$,(#52),#9111);', '$,$,(#52,#54),#9111);'), "IFCTEXT('[]')", `IFCTEXT('${note}')`);
  const name = { 52: 'Set up site', 54: 'Stakeholder management' } as const;
  for (const [what, base, vendor] of [['gedeelde notitieset', toewijzing, false], ['gedeelde notitieset met een vreemd lid', notitie, true]] as const) {
    const src = shared(base);
    const kept = vendor ? [lineOf(src, 9100), lineOf(src, 9110)] : [lineOf(src, 9110)];
    await saved(`18 ${what} van #52 en #54, de projectnaam`, src, rename, [...kept, lineOf(src, 9111), lineOf(src, 9112)]);
    for (const [goneStep, stays] of [[54, 52], [52, 54]] as const) {
      const label = `18 ${what} van #52 en #54, #${goneStep} gewist`;
      await saved(label, src, (d) => storeEdit(d, s => {
        s.setProject({ name: 'Eigen projectnaam' });
        s.deleteTask(d.tasks.find(t => t.name === name[goneStep])!.id);
      }), [...kept, adopted(lineOf(src, 9111)), adopted(lineOf(src, 9112).replace('(#52,#54)', `(#${stays})`))], (reread, _opened, out) => {
        eq(`${label}: heropend zonder de taak, met de notitie`, [reread.tasks.some(t => t.name === name[goneStep]),
          reread.tasks.find(t => t.name === name[stays])?.notes?.map(n => n.text)], [false, ['Bouwhek plaatsen']]);
        eq(`${label}: precies één OPS_TaskNotes`, out.split('\n').filter(l => l.includes("'OPS_TaskNotes'")).length, 1);
      });
    }
  }
}

{
  const label = '19 de gedeelde relatie van schema en taak naar OPS_Baselines, de taak gewist';
  const shared = (related: string) => `#323=IFCRELDEFINESBYPROPERTIES('1zZxOkei4KLh9Y2N3Upoj$',#6,$,$,(${related}),#322);`;
  const src = replace(eigen, shared('#43'), shared('#43,#51'));
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(d.tasks.find(t => t.name === 'Set up site')!.id);
  }), [adopted(shared('#43'))], (reread) => {
    eq(`${label}: heropend zonder de taak, met de baseline`, [reread.tasks.some(t => t.name === 'Set up site'), reread.baselines?.length ?? 0], [false, 1]);
  });
}

const note = JSON.stringify([{ id: 'n1', text: 'Bouwhek plaatsen', done: false }]);
const filled = (t: string) => replace(t, "IFCTEXT('[]')", `IFCTEXT('${note}')`);
const toewijzing = fixture('council/r7sol-vreemd-lid-bij-toewijzing.ifc');
const taskNamed = (d: Domain, name: string) => d.tasks.find(t => t.name === name)!.id;
const notesOf = (reread: Opened, name: string) => reread.tasks.find(t => t.name === name)?.notes?.map(n => n.text) ?? [];
const wipe = (d: Domain) => storeEdit(d, s => {
  s.setProject({ name: 'Eigen projectnaam' });
  for (const b of [...s.baselines]) s.deleteBaseline(b.id);
});
const withVendorNote = (id: number) => after(replace(eigen, "#322=IFCPROPERTYSET('3g2zSB_eMDC7XrKK4BoXvn',#6,'OPS_Baselines',$,(#319,#320,#321));",
  `#322=IFCPROPERTYSET('3g2zSB_eMDC7XrKK4BoXvn',#6,'OPS_Baselines',$,(#319,#320,#321,#${id}));`), '#321=',
[`#${id}=IFCPROPERTYSINGLEVALUE('VendorNote',$,IFCLABEL('van een ander'),$);`]);

{
  const label = '20 een taak met een eigen owner history met een andere CreationDate, naast een los vreemd stuk';
  const planning = `${eigen.slice(0, eigen.indexOf('\n#324=') + 1)}ENDSEC;\nEND-ISO-10303-21;\n`;
  const src = replace(atEnd(after(planning, '#6=', ['#90201=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793000000);']),
    [`#90202=IFCWALL('${g('0Losse0wand')}',$,'Wand',$,$,$,$,$,$);`]),
  "#47=IFCTASK('36RbcbAThP5yCTg$1WDASf',#6,", "#47=IFCTASK('36RbcbAThP5yCTg$1WDASf',#90201,");
  const opened = await openForeign(enc.encode(src));
  const d = cloneDomain(opened);
  rename(d);
  const r = await tryMerge(d, opened.ifcSource!);
  eq(`${label}: weigert, want de twee eigen histories zijn niet één`, r.ok ? 'geschreven' : r.error.cases.map(c => c.kind).filter(k => k === 'niet-eenduidig').length, 2);
}

{
  const label = '21 notities en kleur van een taak leeg, beide sets ook samen in één definitieset';
  const src = atEnd(filled(toewijzing), [
    "#90211=IFCPROPERTYSINGLEVALUE('Color',$,IFCTEXT('#ff0000'),$);",
    `#90212=IFCPROPERTYSET('${g('0Kleur0set')}',#6,'OPS_TaskAppearance',$,(#90211));`,
    `#90213=IFCRELDEFINESBYPROPERTIES('${g('0Kleur0rel')}',#6,$,$,(#52),#90212);`,
    `#90214=IFCRELDEFINESBYPROPERTIES('${g('0Beide0sets')}',#6,$,$,(#52),IFCPROPERTYSETDEFINITIONSET((#9111,#90212)));`,
  ]);
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.updateTask(taskNamed(d, 'Set up site'), { notes: [], color: undefined });
  }), [], (reread, _opened, out) => {
    const task = reread.tasks.find(t => t.name === 'Set up site');
    eq(`${label}: heropend zonder notities en kleur, de definitieset weg`, [task?.notes ?? [], task?.color, out.includes(g('0Beide0sets'))], [[], undefined, false]);
  });
}

{
  const label = '22 de notities van #52 leeg, terwijl een tweede relatie de set ook aan #54 geeft';
  const shared = (related: string) => `#90221=IFCRELDEFINESBYPROPERTIES('${g('0Gedeeld0notities')}',#6,$,$,(${related}),#9111);`;
  const src = atEnd(filled(toewijzing), [shared('#52,#54')]);
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.updateTask(taskNamed(d, 'Set up site'), { notes: [] });
  }), [adopted(shared('#54')), adopted(lineOf(src, 9111))], (reread) => {
    eq(`${label}: heropend met de notitie alleen bij #54`, [notesOf(reread, 'Set up site'), notesOf(reread, 'Stakeholder management')], [[], ['Bouwhek plaatsen']]);
  });
}

{
  const label = '23 een vreemd lid in twee OPS_Baselines van het schema, de gekozen set ook aan een taak, de laatste baseline gewist';
  const src = atEnd(withVendorNote(90231), [
    `#90232=IFCPROPERTYSET('${g('0Tweede0baselines')}',#6,'OPS_Baselines',$,(#90231));`,
    `#90233=IFCRELDEFINESBYPROPERTIES('${g('0Tweede0rel')}',#6,$,$,(#43),#90232);`,
    `#90234=IFCRELDEFINESBYPROPERTIES('${g('0Taak0baselines')}',#6,$,$,(#47),#322);`,
  ]);
  await saved(label, src, wipe, [lineOf(src, 322), lineOf(src, 90231), adopted(lineOf(src, 90232)), adopted(lineOf(src, 90233)), lineOf(src, 90234)], (reread) => {
    eq(`${label}: heropend zonder baselines`, reread.baselines?.length ?? 0, 0);
  });
}

{
  const label = '24 een vreemd lid in OPS_Baselines, de set alleen nog in een definitieset met de kalenderpset, de laatste baseline gewist';
  const wrapper = (sets: string) => `#90242=IFCRELDEFINESBYPROPERTIES('${g('0Schema0setdef')}',#6,$,$,(#43),IFCPROPERTYSETDEFINITIONSET((${sets})));`;
  const src = atEnd(withVendorNote(90241), [wrapper('#322,#40')]);
  await saved(label, src, wipe, [lineOf(src, 90241), wrapper('#40')], (reread, _opened, out) => {
    const set = /^#(\d+)=IFCPROPERTYSET\('3g2zSB_eMDC7XrKK4BoXvn',#\d+,'OPS_Baselines',\$,\(#90241\)\);$/m.exec(out)?.[1];
    eq(`${label}: het vreemde lid blijft in OPS_Baselines van het schema`, set !== undefined && new RegExp(`^#\\d+=IFCRELDEFINESBYPROPERTIES\\('[^']*',#\\d+,\\$,\\$,\\(#43\\),#${set}\\);$`, 'm').test(out), true);
    eq(`${label}: heropend zonder baselines`, reread.baselines?.length ?? 0, 0);
  });
}

{
  const label = '25 een gedeelde notitierelatie met een owner history van Bonsai, een taak gewist en daarna nog eens opgeslagen';
  const bonsai = ["#90251=IFCAPPLICATION(#4,'0.8','Bonsai','Bonsai');", '#90252=IFCOWNERHISTORY(#3,#90251,$,.NOCHANGE.,$,$,$,1793014275);'];
  const src = replace(after(replace(filled(toewijzing), '$,$,(#52),#9111);', '$,$,(#52,#54),#9111);'), '#6=', bonsai),
    "#9112=IFCRELDEFINESBYPROPERTIES('1rel200000000000000000',#6,", "#9112=IFCRELDEFINESBYPROPERTIES('1rel200000000000000000',#90252,");
  await saved(label, src, (d) => storeEdit(d, s => {
    s.setProject({ name: 'Eigen projectnaam' });
    s.deleteTask(taskNamed(d, 'Stakeholder management'));
  }), [...bonsai, adopted(lineOf(src, 9112).replace('(#52,#54)', '(#52)'))], (reread) => {
    eq(`${label}: heropend met de notitie van #52`, notesOf(reread, 'Set up site'), ['Bouwhek plaatsen']);
  });
}

{
  const label = '26 Ctrl+Z na het wissen van een taak uit een gedeelde notitierelatie met een vreemd lid';
  const src = replace(filled(fixture('council/r7sol-vreemd-lid-bij-notitie.ifc')), '$,$,(#52),#9111);', '$,$,(#52,#54),#9111);');
  const doc = await desktopRoute().open(enc.encode(src));
  try {
    const state = doc.store.getState, id = state().tasks.find(t => t.name === 'Stakeholder management')!.id;
    state().deleteTask(id);
    eq(`${label}: na het wissen schrijft Ctrl+S`, await doc.ctrlS(), true);
    state().setProject({ name: 'Eigen projectnaam' });
    eq(`${label}: een tweede opslag zonder de taak schrijft`, await doc.ctrlS(), true);
    state().undo();
    state().undo();
    eq(`${label}: Ctrl+Z bracht de taak terug`, state().tasks.some(t => t.id === id), true);
    eq(`${label}: na Ctrl+Z schrijft Ctrl+S`, await doc.ctrlS(), true);
    const out = text(doc.file()), step = state().ifcSource!.stepIds[`task:${id}`];
    eq(`${label}: de relatie en de set staan er weer met de bytes van de bron`, [lineOf(out, 9112), lineOf(out, 9111), lineOf(out, 9110)],
      [lineOf(src, 9112).replace('(#52,#54)', `(#52,#${step})`), lineOf(src, 9111), lineOf(src, 9110)]);
    const reread = await openForeign(doc.file());
    eq(`${label}: heropend met de notitie van beide taken`, [notesOf(reread, 'Set up site'), notesOf(reread, 'Stakeholder management')], [['Bouwhek plaatsen'], ['Bouwhek plaatsen']]);
    state().setProject({ name: 'Nog een naam' });
    eq(`${label}: een volgende opslag schrijft`, await doc.ctrlS(), true);
    eq(`${label}: geen weigering onderweg`, doc.refusals, []);
  } finally { doc.close(); }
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
