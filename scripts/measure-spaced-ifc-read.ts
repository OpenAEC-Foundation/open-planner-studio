import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { readIFC } from '@/services/ifc/ifcReader';

const [revision, path] = process.argv.slice(2);
const source = readFileSync(path, 'utf8');
const samples: number[] = [];
for (let run = 0; run < 11; run++) {
  const start = performance.now();
  const project = readIFC(source);
  const elapsed = performance.now() - start;
  if (project.tasks.length !== 5000) throw new Error(`Verwacht 5.000 taken, kreeg ${project.tasks.length}`);
  if (run >= 2) samples.push(elapsed);
}
const sorted = [...samples].sort((a, b) => a - b);
console.log(JSON.stringify({ revision, median: sorted[4], samples }));
