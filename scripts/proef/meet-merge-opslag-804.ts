import { performance } from 'node:perf_hooks';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC, writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { cloneDomain, openForeign, tryMerge, type Domain } from '@/../tests/planning/ifcMergeKern';
import { storeEdit } from '@/../tests/planning/ifcAppRoute';

const [sizeText, repsText, armName] = process.argv.slice(2);
const reps = Number(repsText);
const [sizePart, edit = 'taak', only] = sizeText.split('-');
const size = Number(sizePart);

const data = generateBenchmarkProject(size, { seed: 0x5eed });
data.customFieldDefs = [{ id: 'cfd-meet', name: 'Meetveld', type: 'text' }];
if (edit === 'waarden') for (const [i, task] of data.tasks.entries()) task.customFields = { 'cfd-meet': `waarde ${i}` };
data.activityCodeTypes = [{ id: 'act-meet', name: 'Fase', values: [{ id: 'act-meet-v0', code: 'RUW', description: 'ruwbouw', color: '#aabbcc' }] }];
let text = writeIFCWithChoices(data, new Date('2026-01-05T00:00:01Z')).content;
let max = 0;
for (const m of text.matchAll(/^#(\d+)=/gm)) max = Math.max(max, Number(m[1]));
const walls: string[] = [];
let seen = 0;
text = text.replace(/^#(\d+)=IFCRELASSIGNSTOPROCESS\('[^']*',([^,]*),\$,\$,\(([^)]*)\),/gm, (line, id: string, owner: string, members: string) => {
  if (seen++ % 25 !== 0) return line;
  const wall = ++max, n = walls.length;
  walls.push(`#${wall}=IFCWALL('0Rv1635MeetWand${String(n).padStart(7, '0')}',$,'Wand',$,$,$,$,$,$);`);
  return `#${id}=IFCRELASSIGNSTOPROCESS('0Rv1635MeetRel${String(n).padStart(8, '0')}',${owner},$,$,(${members},#${wall}),`;
}).replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `${walls.join('\n')}\nENDSEC;${tail}`);
const opened = await openForeign(new TextEncoder().encode(text));
const leaf = opened.tasks.find(t => t.childIds.length === 0)!.id;
const edited: Domain = edit === 'veld'
  ? await storeEdit(cloneDomain(opened), (s) => { s.addCustomField('Nieuw veld', 'text'); })
  : await storeEdit(cloneDomain(opened), (s) => { s.updateTask(leaf, { description: 'meting' }); });
const warm = await tryMerge(edited, opened.ifcSource!);
if (!warm.ok) throw new Error(`merge weigert: ${warm.error.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ').slice(0, 2000)}`);
const merge: number[] = [], ordinary: number[] = [];
for (let i = 0; i < reps; i++) {
  if (only !== 'gewoon') {
    const t0 = performance.now();
    const r = await tryMerge(edited, opened.ifcSource!);
    merge.push(performance.now() - t0);
    if (!r.ok) throw new Error('merge weigert bij herhaling');
    if (process.env.PAUSE) await new Promise(resolve => setTimeout(resolve, Number(process.env.PAUSE)));
  }
  const t1 = performance.now();
  writeIFC(edited);
  ordinary.push(performance.now() - t1);
}
console.log('MERGEOPSLAG ' + JSON.stringify({ arm: armName, size: sizeText, tasks: edited.tasks.length, preserved: walls.length, merge, ordinary }));
