import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import type { AppState } from '@/state/appStoreFactory';
import { openInStore } from './ifcAppRoute';
import { ROOT } from './ifcBonsaiPin';
import { openForeign, type Domain } from './ifcMergeKern';

function epmWith(replace: readonly (readonly [string, string])[], end: readonly string[] = []): Uint8Array {
  let text = readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  for (const [from, to] of replace) {
    if (!text.includes(from)) throw new Error(`fixture: ${from.slice(0, 5)}`);
    text = text.replace(from, to);
  }
  if (end.length) text = text.replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [...end, `ENDSEC;${tail}`].join('\n'));
  return new TextEncoder().encode(text);
}
const ROOF_SET = "#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156));";
const ROOF_146 = "#146=IFCRELASSIGNSTOPROCESS('2jUD8BMK15MjbFnxgCIsLN',#6,$,$,(#111),$,#65,$);";
const TILING_150 = "#150=IFCRELASSIGNSTOPROCESS('0w6XCAzuS7w$xlYl_2Jydq',#6,$,$,(#113),$,#75,$);";
const props = (list: readonly string[]) => `#157=IFCPROPERTYSET('189__mkvSZ4kbXQD0Hw2XN',#6,'OPS_Assignments',$,(#156${list.map(p => `,${p}`).join('')}));`;
const C = '1XVcwxvomwVx$qDRoCxjQu', T = '3MF88qqAQonUM32TrGFdCU', P = '1Fx9PuEx1ka1W$mXmmN9s0', B = '34SuBObt1dKPNSent0osWG';
const pv = (id: number, guid: string, k: number, units: string) => `#${id}=IFCPROPERTYSINGLEVALUE('${guid}#${k}',$,IFCTEXT('${units}|UNIFORM'),$);`;
const rel = (id: number, guid: string, owner: number, members: string, task = 65) => `#${id}=IFCRELASSIGNSTOPROCESS('${guid}',#${owner},$,$,(${members}),$,#${task},$);`;

export const SOURCES: readonly { name: string; bytes: Uint8Array }[] = [
  { name: 'drie-in-een', bytes: epmWith([[ROOF_SET, props(['#9010', '#9011'])], [ROOF_146, rel(146, '0Rv1637CorpusThree001', 330, '#111,#113,#112')]],
    [pv(9010, T, 1, '4'), pv(9011, P, 2, '3')]) },
  { name: 'dubbel-in-een', bytes: epmWith([[ROOF_SET, props(['#9010', '#9011'])], [ROOF_146, rel(146, '0Rv1637CorpusDouble01', 330, '#111,#111,#112')]],
    [pv(9010, C, 1, '4'), pv(9011, P, 2, '3')]) },
  { name: 'twee-relaties-zelfde-resource', bytes: epmWith([[ROOF_SET, props(['#9010', '#9011'])], [ROOF_146, rel(146, '0Rv1637CorpusCarp2u01', 330, '#111')]],
    [rel(9004, '0Rv1637CorpusCarpPla1', 330, '#111,#112'), pv(9010, C, 1, '4'), pv(9011, P, 2, '3')]) },
  { name: 'gemengd-eigen-vreemd', bytes: epmWith([[ROOF_SET, props(['#9010', '#9011', '#9012'])], [ROOF_146, `${ROOF_146}\n${rel(9004, '0Rv1637MixCorpus00001', 330, '#113,#111')}`]],
    [rel(9005, '0Rv1637MixOwnPlaster1', 6, '#112'), pv(9010, T, 1, '4'), pv(9011, C, 2, '0.5'), pv(9012, P, 3, '3')]) },
  { name: 'dubbel-over-twee', bytes: epmWith([[ROOF_SET, props(['#9010', '#9011', '#9012', '#9013'])], [ROOF_146, rel(146, '0Rv1637DupTwoFirst001', 330, '#111,#113,#111')]],
    [rel(9004, '0Rv1637DupTwoSecond01', 330, '#113,#111'), pv(9010, T, 1, '4'), pv(9011, C, 2, '0.5'), pv(9012, T, 3, '1.5'), pv(9013, C, 4, '3')]) },
  { name: 'twee-taken', bytes: epmWith([[ROOF_SET, props(['#9010'])], [ROOF_146, rel(146, '0Rv1637TwoTaskRoof001', 330, '#111,#110')],
    [TILING_150, rel(150, '0Rv1637TwoTaskTile001', 330, '#113,#111')]], [pv(9010, B, 1, '1.5')]) },
];

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function relations(text: string): string[] {
  const nameOf = (id: string) => text.match(new RegExp(`^#${id}=IFC\\w+\\('[^']*',[^,]*,'((?:[^']|'')*)'`, 'm'))?.[1] ?? `#${id}`;
  return [...text.matchAll(/^#\d+=IFCRELASSIGNSTOPROCESS\('([^']*)',(#\d+),\$,\$,\(([^)]*)\),\$,#(\d+),[^;]*\);$/gm)]
    .map(m => `${m[1]} ${m[2] === '#330' ? 'corpus' : 'ops'} ${nameOf(m[4])}: ${m[3].split(',').filter(Boolean).map(x => nameOf(x.trim().slice(1))).join(',')}`);
}

const units = (d: Pick<Domain, 'tasks' | 'resources' | 'assignments'>) => d.tasks.flatMap(t => d.assignments.filter(a => a.taskId === t.id)
  .map(a => `${t.name}: ${d.resources.find(r => r.id === a.resourceId)?.name} ${a.unitsPerDay}`));

type Step = string;
const FIXED: readonly { name: string; source: number; steps: readonly Step[] }[] = [
  { name: 'bevinding 1', source: 0, steps: ['- Tilers#0', 'opslaan', '- Plasterers#0', 'opslaan', 'ctrl+z', 'opslaan', 'ctrl+z', 'opslaan'] },
  { name: 'bevinding 2', source: 1, steps: ['- Carpenters#1', 'opslaan', 'ctrl+z', 'opslaan'] },
  { name: 'bevinding 2, eerste Carpenters', source: 1, steps: ['- Carpenters#0', 'opslaan', 'ctrl+z', 'opslaan'] },
  { name: 'bevinding 3', source: 2, steps: ['dak gewist', 'opslaan', 'ctrl+z', 'opslaan'] },
];
async function saved(session: Awaited<ReturnType<typeof openInStore>>) {
  const { ifcSource, ...d } = session.snapshot(session.store);
  try {
    const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
    session.store.setState((x) => { x.ifcSource = prepared.source as never; });
    const text = new TextDecoder().decode(prepared.bytes);
    return { step: 'opslaan', result: 'geschreven', units: units(d as Domain), reopened: units(await openForeign(prepared.bytes)), relations: relations(text) };
  } catch (e) {
    return { step: 'opslaan', result: e instanceof MergeNeedsPhase2Error ? e.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ') : `fout: ${String(e)}` };
  }
}
for (const f of FIXED) {
  const session = await openInStore(SOURCES[f.source].bytes);
  const st = () => session.store.getState() as AppState;
  const out: unknown[] = [{ step: 'bron', relations: relations(new TextDecoder().decode(SOURCES[f.source].bytes)), units: units(st()) }];
  for (const step of f.steps) {
    const s = st();
    if (step === 'opslaan') { out.push(await saved(session)); continue; }
    if (step === 'ctrl+z') s.undo();
    else if (step === 'dak gewist') s.deleteTask(s.tasks.find(t => t.name === 'Install roof structure')!.id);
    else {
      const [name, rank] = step.slice(2).split('#');
      const roof = s.tasks.find(t => t.name === 'Install roof structure')!.id, res = s.resources.find(r => r.name === name)!.id;
      s.unassignResource(s.assignments.filter(a => a.taskId === roof && a.resourceId === res)[Number(rank)].id);
    }
    out.push({ step });
  }
  console.log(`VAST ${JSON.stringify({ name: f.name, out })}`);
}
if (process.env.ORAKEL_ALLEEN_VAST) process.exit(0);

const SEED = Number(process.env.ORAKEL_SEED ?? 1637), PER = Number(process.env.ORAKEL_PER ?? 40);
const random = seeded(SEED);
for (const source of SOURCES) {
  for (let run = 0; run < PER; run++) {
    const session = await openInStore(source.bytes);
    const st = () => session.store.getState();
    const out: { step: string; result?: string; units?: string[]; reopened?: string[]; relations?: string[] }[] = [];
    let done = 0, undone = 0;
    const roof = 'Install roof structure';
    const length = 5 + Math.floor(random() * 8);
    for (let i = 0; i < length; i++) {
      const k = random(), s = st() as AppState, before = s.historyEvents.length;
      let step: string;
      if (k < 0.3) {
        const { ifcSource, ...d } = session.snapshot(session.store);
        try {
          const prepared = await prepareIfcWrite(d as Domain, ifcSource!);
          session.store.setState((x) => { x.ifcSource = prepared.source as never; });
          const text = new TextDecoder().decode(prepared.bytes);
          out.push({ step: 'opslaan', result: 'geschreven', units: units(d as Domain), reopened: units(await openForeign(prepared.bytes)), relations: relations(text) });
        } catch (e) {
          out.push({ step: 'opslaan', result: e instanceof MergeNeedsPhase2Error ? e.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ') : `fout: ${String(e)}` });
        }
        continue;
      }
      if (k < 0.45) {
        if (done - undone === 0) { out.push({ step: 'geen ctrl+z' }); continue; }
        s.undo(); undone++; out.push({ step: 'ctrl+z' }); continue;
      }
      if (k < 0.52) {
        if (undone === 0) { out.push({ step: 'geen ctrl+y' }); continue; }
        s.redo(); undone--; out.push({ step: 'ctrl+y' }); continue;
      }
      const onRoof = s.assignments.filter(a => s.tasks.find(t => t.id === a.taskId)?.name === roof || random() < 0.3);
      if (k < 0.8) {
        if (onRoof.length === 0) { out.push({ step: 'geen toewijzing' }); continue; }
        const a = onRoof[Math.floor(random() * onRoof.length)];
        const rank = s.assignments.filter(x => x.taskId === a.taskId && x.resourceId === a.resourceId).indexOf(a);
        step = `${s.tasks.find(t => t.id === a.taskId)!.name} - ${s.resources.find(r => r.id === a.resourceId)!.name}#${rank}`;
        s.unassignResource(a.id);
      } else if (k < 0.87) {
        const used = s.resources.filter(r => s.assignments.some(a => a.resourceId === r.id));
        if (used.length === 0) { out.push({ step: 'geen resource' }); continue; }
        const r = used[Math.floor(random() * used.length)];
        step = `${r.name} uit de bibliotheek`;
        s.removeResource(r.id);
      } else if (k < 0.94) {
        const tasks = s.tasks.filter(t => s.assignments.some(a => a.taskId === t.id));
        if (tasks.length === 0) { out.push({ step: 'geen taak' }); continue; }
        const t = tasks[Math.floor(random() * tasks.length)];
        step = `${t.name} gewist`;
        s.deleteTask(t.id);
      } else {
        const tasks = s.tasks.filter(t => t.childIds.length === 0 && !t.isMilestone);
        const t = tasks.find(x => x.name === roof) ?? tasks[0];
        const r = s.resources[Math.floor(random() * s.resources.length)];
        if (!t || !r) { out.push({ step: 'geen toewijzen' }); continue; }
        step = `${t.name} + ${r.name}`;
        s.assignResource(t.id, r.id, 1);
      }
      const grown = st().historyEvents.length - before;
      if (grown > 0) { done = done - undone + grown; undone = 0; }
      out.push({ step });
    }
    console.log(`ORAKEL ${JSON.stringify({ source: source.name, run, out })}`);
  }
}
