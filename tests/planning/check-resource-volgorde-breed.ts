import { Session } from 'node:inspector/promises';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { loadStore, storeEdit } from './ifcAppRoute';
import { cloneDomain, openForeign, tryMerge, type Domain } from './ifcMergeKern';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();

const LABOR = { description: '', type: 'LABOR' as const, maxUnits: 1 };
const SIZES = [2000, 8000] as const;
const GROWTH = 4.2;

async function wideSource(n: number): Promise<{ bytes: Uint8Array; relations: readonly string[] }> {
  const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
  const context = createAppStoreContext();
  const s = () => context.store.getState();
  const task = s().addTask({ name: 'T' });
  const first = s().addResource({ name: 'R0', ...LABOR });
  s().assignResource(task, first, 1);
  const template = s().resources.find(r => r.id === first)!;
  context.store.setState((st) => {
    const t = st.tasks.find(x => x.id === task)!;
    for (let i = 1; i < n; i++) {
      st.resources.push({ ...structuredClone(template), id: `res-breed-${i}`, name: `R${i}` });
      st.assignments.push({ id: `asgn-breed-${i}`, taskId: task, resourceId: `res-breed-${i}`, unitsPerDay: 1 });
      t.resourceIds.push(`res-breed-${i}`);
    }
  });
  const text = writeIFC(buildWriteIFCInput(s(), 'merge'));
  const [line, id, owner, list] = text.match(/^#(\d+)=IFCRELASSIGNSTOPROCESS\('[^']*',(#\d+),\$,\$,\(([^)]*)\).*$/m)!;
  const members = list.split(','), half = members.length / 2;
  const firstHalf = line.replace(`(${list})`, () => `(${members.slice(0, half).join(',')},#999001)`);
  const secondHalf = line.replace(`#${id}=`, () => '#999002=').replace(/IFCRELASSIGNSTOPROCESS\('[^']*'/, () => "IFCRELASSIGNSTOPROCESS('2BreedRelatieTweede001'")
    .replace(`(${list})`, () => `(${members.slice(half + 1).join(',')},#999003)`);
  const own = line.replace(`#${id}=`, () => '#999004=').replace(/IFCRELASSIGNSTOPROCESS\('[^']*'/, () => "IFCRELASSIGNSTOPROCESS('2BreedRelatieEigen0001'")
    .replace(`(${list})`, () => `(${members[half]})`);
  const walls = [`#999001=IFCWALL('2BreedWandBreedWand001',${owner},'Wand',$,$,$,$,$,$);`, `#999003=IFCWALL('2BreedWandTweedeWand01',${owner},'Wand',$,$,$,$,$,$);`];
  const bytes = new TextEncoder().encode(text.replace(line, () => `${firstHalf}\n${own}\n${secondHalf}`)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [...walls, `ENDSEC;${tail}`].join('\n')));
  return { bytes, relations: [firstHalf, secondHalf] };
}

const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });

async function calls<T>(run: () => Promise<T>): Promise<{ value: T; calls: number }> {
  await session.post('Profiler.takePreciseCoverage');
  const value = await run();
  const { result } = await session.post('Profiler.takePreciseCoverage');
  let total = 0;
  for (const script of result) for (const f of script.functions) total += f.ranges[0]?.count ?? 0;
  return { value, calls: total };
}

const counted = new Map<number, { save: number; reopen: number }>();
for (const n of SIZES) {
  const label = `merge-route (flag aan), één taak met ${n} resources in twee gemengde relaties met elk een wand en een eigen toewijzing ertussen, alleen de omschrijving van de taak gewijzigd`;
  const { bytes, relations } = await wideSource(n);
  const opened = await openForeign(bytes);
  const edited: Domain = await storeEdit(cloneDomain(opened), (s) => { s.updateTask(s.tasks.find(t => t.name === 'T')!.id, { description: 'breed' }); });
  const saved = await calls(() => tryMerge(edited, opened.ifcSource!));
  const result = saved.value;
  eq(`${label}: bewaakt opgeslagen`, result.ok ? 'geschreven' : result.error.cases.map(c => `${c.kind}: ${c.detail}`), 'geschreven');
  if (!result.ok) continue;
  const written = new TextDecoder().decode(result.bytes);
  eq(`${label}: beide relaties blijven bytegelijk, met elke resource en hun wand`, relations.map(r => written.includes(`\n${r}\n`) || written.includes(`\n${r}\r\n`)), [true, true]);
  const reopened = await calls(() => openForeign(result.bytes));
  eq(`${label}: na heropenen dezelfde toewijzingen in dezelfde volgorde`,
    reopened.value.assignments.map(a => reopened.value.resources.find(r => r.id === a.resourceId)?.name).join(),
    edited.assignments.map(a => edited.resources.find(r => r.id === a.resourceId)?.name).join());
  counted.set(n, { save: saved.calls, reopen: reopened.calls });
}

const [small, large] = SIZES.map(n => counted.get(n));
if (small && large) {
  const factor = large.save / small.save, reopenFactor = large.reopen / small.reopen;
  console.log(`functieaanroepen bij ${SIZES[0]} en ${SIZES[1]} resources: opslaan ${small.save} en ${large.save} (factor ${factor.toFixed(3)}), heropenen ${small.reopen} en ${large.reopen} (factor ${reopenFactor.toFixed(3)})`);
  eq(`merge-route (flag aan), brede toewijzingslijst: bij ${SIZES[1] / SIZES[0]} keer zoveel resources groeit het werk van de bewaakte opslag hoogstens ${GROWTH} keer`,
    factor <= GROWTH, true);
  eq(`merge-route (flag aan), brede toewijzingslijst: bij ${SIZES[1] / SIZES[0]} keer zoveel resources groeit het werk van heropenen hoogstens ${GROWTH} keer`,
    reopenFactor <= GROWTH, true);
}
await session.post('Profiler.stopPreciseCoverage');
session.disconnect();

finish('resource-volgorde-breed');
