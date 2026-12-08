import { performance } from 'node:perf_hooks';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { cloneDomain, openForeign, tryMerge, type Domain } from '@/../tests/planning/ifcMergeKern';
import { loadStore, storeEdit } from '@/../tests/planning/ifcAppRoute';

const [sizeText, repsText, armName] = process.argv.slice(2);
const reps = Number(repsText);
const [sizePart, layout = 'twee'] = sizeText.split('-');
const n = Number(sizePart), ownBetween = layout === 'eigen';
const LABOR = { description: '', type: 'LABOR' as const, maxUnits: 1 };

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
const members = list.split(','), half = members.length / 2, rest = ownBetween ? half + 1 : half;
const firstHalf = line.replace(`(${list})`, () => `(${members.slice(0, half).join(',')},#999001)`);
const secondHalf = line.replace(`#${id}=`, () => '#999002=').replace(/IFCRELASSIGNSTOPROCESS\('[^']*'/, () => "IFCRELASSIGNSTOPROCESS('2BreedRelatieTweede001'")
  .replace(`(${list})`, () => `(${members.slice(rest).join(',')},#999003)`);
const between = line.replace(`#${id}=`, () => '#999004=').replace(/IFCRELASSIGNSTOPROCESS\('[^']*'/, () => "IFCRELASSIGNSTOPROCESS('2BreedEigenTussen00001'")
  .replace(`(${list})`, () => `(${members[half]})`);
const walls = [`#999001=IFCWALL('2BreedWandBreedWand001',${owner},'Wand',$,$,$,$,$,$);`, `#999003=IFCWALL('2BreedWandTweedeWand01',${owner},'Wand',$,$,$,$,$,$);`];
const bytes = new TextEncoder().encode(text.replace(line, () => (ownBetween ? [firstHalf, between, secondHalf] : [firstHalf, secondHalf]).join('\n'))
  .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => [...walls, `ENDSEC;${tail}`].join('\n')));

const opened = await openForeign(bytes);
const edited: Domain = await storeEdit(cloneDomain(opened), (st) => { st.updateTask(st.tasks.find(t => t.name === 'T')!.id, { description: 'breed' }); });
const warm = await tryMerge(edited, opened.ifcSource!);
if (!warm.ok) throw new Error(`merge weigert: ${warm.error.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ').slice(0, 2000)}`);
const merge: number[] = [], ordinary: number[] = [];
for (let i = 0; i < reps; i++) {
  const t0 = performance.now();
  const r = await tryMerge(edited, opened.ifcSource!);
  merge.push(performance.now() - t0);
  if (!r.ok) throw new Error('merge weigert bij herhaling');
  if (process.env.PAUSE) await new Promise(resolve => setTimeout(resolve, Number(process.env.PAUSE)));
  const t1 = performance.now();
  writeIFC(edited);
  ordinary.push(performance.now() - t1);
}
console.log('MERGEOPSLAG ' + JSON.stringify({ arm: armName, size: sizeText, tasks: edited.tasks.length, preserved: 2, merge, ordinary }));
