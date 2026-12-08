import { performance, PerformanceObserver } from 'node:perf_hooks';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC, writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { cloneDomain, openForeign, tryMerge, type Domain } from '@/../tests/planning/ifcMergeKern';
import { storeEdit } from '@/../tests/planning/ifcAppRoute';

const [sizeText, repsText, armName] = process.argv.slice(2);
const reps = Number(repsText);
const [sizePart, edit = 'taak'] = sizeText.split('-');
const size = Number(sizePart);

const data = generateBenchmarkProject(size, { seed: 0x5eed });
data.customFieldDefs = [{ id: 'cfd-meet', name: 'Meetveld', type: 'text' }];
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
if (process.argv[5] === 'profile') {
  const timed = () => { const t = performance.now(); writeIFC(edited); return performance.now() - t; };
  const pure = Array.from({ length: 25 }, timed);
  const once = await tryMerge(edited, opened.ifcSource!);
  if (!once.ok) throw new Error('merge weigert');
  const post = Array.from({ length: 25 }, timed);
  console.log('PROFIEL ' + JSON.stringify({ arm: armName, size: sizeText, pure, post }));
  process.exit(0);
}
const warm = await tryMerge(edited, opened.ifcSource!);
if (!warm.ok) throw new Error(`merge weigert: ${warm.error.cases.map(c => `${c.kind}: ${c.detail}`).join(' | ').slice(0, 2000)}`);
const gcs: { start: number; end: number; kind: number }[] = [];
const observer = new PerformanceObserver(list => { for (const e of list.getEntries()) gcs.push({ start: e.startTime, end: e.startTime + e.duration, kind: (e as unknown as { detail?: { kind?: number } }).detail?.kind ?? 0 }); });
observer.observe({ entryTypes: ['gc'] });
const merge: number[] = [], ordinary: number[] = [], windows: [number, number][] = [], settled: number[] = [];
for (let i = 0; i < reps; i++) {
  const t0 = performance.now();
  const r = await tryMerge(edited, opened.ifcSource!);
  merge.push(performance.now() - t0);
  if (!r.ok) throw new Error('merge weigert bij herhaling');
  if (process.env.PAUSE) await new Promise(resolve => setTimeout(resolve, Number(process.env.PAUSE)));
  if (process.env.MARK) console.log('ORD-START');
  const t1 = performance.now();
  writeIFC(edited);
  const t2 = performance.now();
  if (process.env.MARK) console.log('ORD-END');
  ordinary.push(t2 - t1);
  windows.push([t1, t2]);
  const collect = (globalThis as { gc?: () => void }).gc;
  if (collect) {
    collect();
    if (process.env.MARK) console.log('SET-START');
    const t3 = performance.now();
    writeIFC(edited);
    settled.push(performance.now() - t3);
    if (process.env.MARK) console.log('SET-END');
  }
}
await new Promise(resolve => setTimeout(resolve, 100));
observer.disconnect();
const inWindow = ([a, b]: [number, number]) => gcs.filter(g => g.end > a && g.start < b);
const ordinaryGc = windows.map(w => inWindow(w).reduce((sum, g) => sum + Math.min(g.end, w[1]) - Math.max(g.start, w[0]), 0));
const ordinaryGcKinds = windows.map(w => inWindow(w).map(g => g.kind));
console.log('MERGEOPSLAG ' + JSON.stringify({ arm: armName, size: sizeText, tasks: edited.tasks.length, preserved: walls.length, merge, ordinary, ordinaryGc, ordinaryGcKinds, settled }));
