import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { solveOptionsFor, projectDurationUnit } from '@/engine/scheduler/solveInput';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { applyCpmResult } from '@/engine/scheduler/applyCpmResult';
import { writeIFCWithChoices } from '@/services/ifc/ifcWriter';
import { writeIfcx } from '@/services/ifc/ifcx';
import { ifcxModel, stepModel } from './measure-large-plans-model';
import { readIFCWithXerReconstruction } from '@/services/formatRegistry';
import { isLeafTask } from '@/utils/taskHierarchy';
import type { Task } from '@/types/task';

const SEED = 0x5eed;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const out = arg('--out');
if (!out) {
  console.error('gebruik: measure-large-plans-data.ts --out <map> [--sizes 1000,5000,10000] [--repeats 3]');
  process.exit(2);
}
const sizes = (arg('--sizes') ?? '1000,5000,10000').split(',').map(Number);
const repeats = Math.max(1, Number(arg('--repeats') ?? 3));
const format = arg('--format') ?? 'ifc';
const model = arg('--model') ?? 'none';
const compactTaskTimes = process.argv.includes('--compact-taaktijden');
const measureIndent = process.argv.includes('--meet-inspringen');
const measureCalendar = process.argv.includes('--meet-kalender');
const megabytes = model === 'none' ? 0 : Number(model);
if (!['ifc', 'ifcx'].includes(format) || (model !== 'none' && !(Number.isFinite(megabytes) && megabytes > 0))) throw new Error('ongeldige --format of --model');
const clock = new Date('2026-01-05T00:00:01Z');
if (sizes.some(s => !Number.isInteger(s) || s < 10)) {
  console.error(`ongeldige --sizes: ${arg('--sizes')}`);
  process.exit(2);
}
mkdirSync(out, { recursive: true });

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const r = (v: number) => Math.round(v * 10) / 10;
  return { median: r(median), min: r(sorted[0]), max: r(sorted[sorted.length - 1]), samples: samples.map(r) };
}

function normalizeWriteTime(ifc: string): string {
  const stamp = /^FILE_NAME\('[^']*','([^']*)'/m.exec(ifc)?.[1];
  const withoutStamp = stamp ? ifc.split(`'${stamp}'`).join("'<tijd>'") : ifc;
  return withoutStamp.replace(/^(#\d+=IFCOWNERHISTORY\((?:[^,]*,){7})\d+\)/m, '$1<tijd>)');
}

function depthOf(task: Task, byId: Map<string, Task>): number {
  let d = 0;
  let cur = task;
  while (cur.parentId) {
    const p = byId.get(cur.parentId);
    if (!p) break;
    cur = p;
    d++;
  }
  return d;
}

const datasets = [];
for (const size of sizes) {
  const generated = generateBenchmarkProject(size, { seed: SEED });
  if (measureIndent) {
    const first = generated.tasks.find(task => task.id === 'bm-leaf-0');
    const parent = generated.tasks.find(task => task.id === first?.parentId);
    if (!parent || parent.childIds[0] !== first?.id || parent.childIds.length < 2) throw new Error('Zustertaken voor inspringen ontbreken');
    const indentPair = new Set(parent.childIds.slice(0, 2));
    generated.sequences = generated.sequences.filter(relation => !indentPair.has(relation.predecessorId) && !indentPair.has(relation.successorId));
    generated.assignments = generated.assignments.filter(assignment => !indentPair.has(assignment.taskId));
    for (const task of generated.tasks) if (indentPair.has(task.id)) task.resourceIds = [];
  }
  const data = compactTaskTimes ? {
    ...generated,
    sequences: generated.sequences.filter((_, position) => position % 4 === 0),
    assignments: [],
    tasks: generated.tasks.map(task => ({ ...task, resourceIds: [] })),
  } : generated;
  const byId = new Map(data.tasks.map(t => [t.id, t]));
  const leaves = data.tasks.filter(isLeafTask);
  const summaries = data.tasks.filter(t => !isLeafTask(t));
  const summaryLevels = new Set(summaries.map(t => depthOf(t, byId)));
  const maxDepth = Math.max(...data.tasks.map(t => depthOf(t, byId)));
  const relationsByType: Record<string, number> = {};
  for (const s of data.sequences) relationsByType[s.type] = (relationsByType[s.type] ?? 0) + 1;
  const resourcesByType: Record<string, number> = {};
  for (const r of data.resources) resourcesByType[r.type] = (resourcesByType[r.type] ?? 0) + 1;
  const { sequences: expanded } = expandSummaryRelations(data.tasks, data.sequences);

  const cpm: number[] = [];
  let result = null as ReturnType<CPMSolver['solve']> | null;
  for (let i = 0; i < repeats; i++) {
    const solver = new CPMSolver(leaves, expanded, data.calendar, [data.calendar], solveOptionsFor(data.project));
    const t0 = performance.now();
    result = solver.solve();
    cpm.push(performance.now() - t0);
  }
  if (!result || result.error) throw new Error(`rekenen mislukt bij ${size}: ${result?.error ?? 'geen resultaat'}`);
  applyCpmResult(data.tasks, result, { projectCalendar: data.calendar, calendars: [data.calendar], summaryDurationUnit: projectDurationUnit(data.project) });
  const critical = [...result.tasks.values()].filter(t => t.isCritical).length;

  const write: number[] = [];
  let ifc = '';
  for (let i = 0; i < repeats; i++) {
    const t0 = performance.now();
    const input = measureCalendar ? { ...data, resourceCalendars: [{ ...data.calendar, id: 'meting-kalender', name: 'Meetkalender' }] } : data;
    ifc = writeIFCWithChoices(input, clock).content;
    write.push(performance.now() - t0);
  }
  const read: number[] = [];
  let readTasks = 0;
  for (let i = 0; i < repeats; i++) {
    const t0 = performance.now();
    const parsed = await readIFCWithXerReconstruction(ifc);
    read.push(performance.now() - t0);
    readTasks = parsed.tasks.length;
  }
  if (readTasks !== data.tasks.length) throw new Error(`round-trip ${size}: ${readTasks} ≠ ${data.tasks.length} taken`);

  const file = `plan-${size}.${format}`;
  const path = join(out, file);
  const modelFile = megabytes ? (format === 'ifcx' ? 'gebouw.ifcx' : 'gebouw.step') : null;
  if (format === 'ifcx') {
    let modelSource;
    if (modelFile) {
      const text = ifcxModel(megabytes);
      writeFileSync(join(out, modelFile), text);
      modelSource = { fileName: modelFile, sha256: createHash('sha256').update(text).digest('hex') };
    }
    writeFileSync(path, writeIfcx({ ...data, modelSource }, clock));
  } else if (modelFile) {
    const { parts, project } = stepModel(ifc, megabytes);
    const end = project.lastIndexOf('ENDSEC;');
    if (end < 0) throw new Error('STEP-slot ontbreekt');
    const partPath = join(out, modelFile);
    writeFileSync(partPath, parts.join(''));
    writeFileSync(path, project.slice(0, end));
    appendFileSync(path, readFileSync(partPath));
    appendFileSync(path, project.slice(end));
  } else writeFileSync(path, ifc);
  const cal = data.calendar;
  datasets.push({
    size,
    file, format, modelFile, modelMB: megabytes,
    modelBytes: modelFile ? statSync(join(out, modelFile)).size : 0,
    fileBytes: statSync(path).size,
    fileSha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    ifcBytes: Buffer.byteLength(ifc),
    contentSha256: createHash('sha256').update(normalizeWriteTime(ifc)).digest('hex'),
    generator: { function: 'generateBenchmarkProject', seed: `0x${SEED.toString(16)}`, resourceCount: data.resources.length },
    tasks: data.tasks.length,
    leafWorkTasks: leaves.filter(t => !t.isMilestone).length,
    milestones: leaves.filter(t => t.isMilestone).length,
    summaryTasks: summaries.length,
    summaryLevels: summaryLevels.size,
    wbsDepth: maxDepth + 1,
    relations: data.sequences.length,
    relationsByType,
    relationsWithLag: data.sequences.filter(s => s.lagDays !== 0).length,
    resources: data.resources.length,
    resourcesByType,
    assignments: data.assignments.length,
    tasksWithAssignment: new Set(data.assignments.map(a => a.taskId)).size,
    calendars: [{
      name: cal.name,
      workDays: cal.workDays,
      hours: `${String(cal.workStartHour).padStart(2, '0')}:00-${String(cal.workEndHour).padStart(2, '0')}:00`,
      hoursPerDay: cal.hoursPerDay,
      holidayPeriods: cal.holidays.length,
    }],
    projectStart: data.project.startDate,
    computedFinish: result.projectEnd ?? null,
    criticalTasks: critical,
    node: { repeats, cpmMs: stats(cpm), ifcWriteMs: stats(write), ifcReadMs: stats(read) },
  });
  console.log(`dataset ${size}: ${data.tasks.length} taken, ${data.sequences.length} relaties, ${data.assignments.length} toewijzingen, ${(Buffer.byteLength(ifc) / 1e6).toFixed(1)} MB`);
}

writeFileSync(join(out, 'datasets.json'), JSON.stringify({ seed: SEED, sizes, repeats, datasets }, null, 2));
