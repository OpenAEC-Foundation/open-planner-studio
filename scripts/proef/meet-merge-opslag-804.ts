import { performance } from 'node:perf_hooks';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC, writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { cloneDomain, openForeign, tryMerge, type Domain } from '@/../tests/planning/ifcMergeKern';
import { storeEdit } from '@/../tests/planning/ifcAppRoute';

const [sizeText, repsText, armName] = process.argv.slice(2);
const size = Number(sizeText), reps = Number(repsText);
const data = generateBenchmarkProject(size, { seed: 0x5eed });
let text = writeIFCWithChoices(data, new Date('2026-01-05T00:00:01Z')).content;
let max = 0;
for (const m of text.matchAll(/^#(\d+)=/gm)) max = Math.max(max, Number(m[1]));
const walls: string[] = [];
let seen = 0;
text = text.replace(/^#(\d+)=IFCRELASSIGNSTOPROCESS\('[^']*',([^,]*),\$,\$,\(([^)]*)\),/gm, (line, id: string, owner: string, members: string) => {
  if (seen++ % 25 !== 0) return line;
  const wall = ++max, n = walls.length;
  walls.push(`#${wall}=IFCWALL('0Rv1622MeetWand${String(n).padStart(7, '0')}',$,'Wand',$,$,$,$,$,$);`);
  return `#${id}=IFCRELASSIGNSTOPROCESS('0Rv1622MeetRel${String(n).padStart(8, '0')}',${owner},$,$,(${members},#${wall}),`;
}).replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `${walls.join('\n')}\nENDSEC;${tail}`);
const opened = await openForeign(new TextEncoder().encode(text));
const leaf = opened.tasks.find(t => t.childIds.length === 0)!.id;
const edited: Domain = await storeEdit(cloneDomain(opened), (s) => { s.updateTask(leaf, { description: 'meting' }); });
const warm = await tryMerge(edited, opened.ifcSource!);
if (!warm.ok) throw new Error(`merge weigert: ${warm.error.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ').slice(0, 2000)}`);
const out = new TextDecoder().decode(warm.bytes);
const kept = walls.filter((_w, n) => out.includes(`'0Rv1622MeetRel${String(n).padStart(8, '0')}'`)).length;
const merge: number[] = [], ordinary: number[] = [];
for (let i = 0; i < reps; i++) {
  const t0 = performance.now();
  const r = await tryMerge(edited, opened.ifcSource!);
  merge.push(performance.now() - t0);
  if (!r.ok) throw new Error('merge weigert bij herhaling');
  const t1 = performance.now();
  writeIFC(edited);
  ordinary.push(performance.now() - t1);
}
console.log('MERGEOPSLAG ' + JSON.stringify({ arm: armName, size, tasks: edited.tasks.length, assignments: edited.assignments.length,
  preserved: walls.length, keptRelations: kept, merge, ordinary }));
