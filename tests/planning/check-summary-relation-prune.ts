import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { expandSummaryRelations, foldSyntheticSequenceIds } from '@/engine/scheduler/expandSummaryRelations';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { isLeafTask } from '@/utils/taskHierarchy';
import type { Task } from '@/types/task';
import type { Sequence, SequenceType } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { checkVoltooid } from './checkVoltooid';

const diffs: string[] = [];
let checks = 0;
const DAY: WorkCalendar = {
  id: 'c', name: 'c', description: 'c', workDays: [1, 2, 3, 4, 5], workStartHour: 8, workEndHour: 16, hoursPerDay: 8,
  holidays: [{ name: 'x', startDate: '2026-06-10', endDate: '2026-06-11' }],
};
const BAND = [{ start: 480, end: 960 }];
const HOUR = { ...DAY, id: 'h', workTime: { byWeekday: { 1: BAND, 2: BAND, 3: BAND, 4: BAND, 5: BAND, 6: [], 7: [] } } } as WorkCalendar;
const TYPES: SequenceType[] = ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH'];

let seed = 0x9e3779b9;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

let mixed = false;
let mixedUnits = false;
function mk(id: string, dur: number, parentId: string | null, hoursIn: boolean): Task {
  const hours = mixed && mixedUnits ? rnd() < 0.3 : hoursIn;
  const time = createDefaultTaskTime('2026-06-01', hours ? dur * 8 : dur, hours ? 'hours' as never : undefined) as Task['time'];
  const t = {
    id, name: id, description: '', wbsCode: '', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: dur === 0, priority: 500, parentId, childIds: [], time, resourceIds: [],
  } as Task;
  const r = rnd();
  if (r < 0.06) t.manuallyScheduled = true;
  else if (r < 0.12) t.constraint = { type: 'SNET', date: '2026-06-08' };
  else if (r < 0.16) t.constraint = { type: 'MSO', date: '2026-06-03' };
  else if (r < 0.2) t.constraint = { type: 'ALAP' };
  if (mixed && (parentId === null || mixedUnits) && rnd() < 0.3) t.time.durationType = 'ELAPSEDTIME';
  return t;
}

function mixLag(seq: Sequence): Sequence {
  if (!mixed) return seq;
  if (rnd() < 0.15) seq.lagMinutes = pick([60, 120, 600, 1200]);
  if (rnd() < 0.1) seq.lagUnit = 'ELAPSEDTIME';
  return seq;
}

function project(hours: boolean) {
  const tasks: Task[] = [];
  const seqs: Sequence[] = [];
  const S1 = mk('S1', 1, null, hours); const S2 = mk('S2', 1, null, hours);
  S1.manuallyScheduled = S2.manuallyScheduled = undefined; S1.constraint = S2.constraint = undefined;
  tasks.push(S1, S2, mk('PRE', 3, null, hours));
  for (const [sid, prefix] of [['S1', 'P'], ['S2', 'Q']] as const) {
    const n = 5 + Math.floor(rnd() * 4);
    const parent = sid === 'S1' ? S1 : S2;
    for (let i = 0; i < n; i++) {
      const t = mk(`${prefix}${i}`, rnd() < 0.12 ? 0 : 1 + Math.floor(rnd() * 5), sid, hours);
      tasks.push(t); parent.childIds.push(t.id);
      if (i > 0 && rnd() < 0.8) {
        const from = `${prefix}${Math.floor(rnd() * i)}`;
        seqs.push(mixLag({ id: `${from}-${t.id}`, predecessorId: from, successorId: t.id, type: pick(TYPES), lagDays: rnd() < 0.2 ? -1 : Math.floor(rnd() * 3) }));
      }
    }
  }
  seqs.push({ id: 'pre', predecessorId: 'PRE', successorId: 'P1', type: 'FINISH_START', lagDays: 1 });
  tasks.push(mk('END', 1, null, hours));
  seqs.push({ id: 'end', predecessorId: 'Q0', successorId: 'END', type: 'FINISH_START', lagDays: 0 });
  const rel: Sequence = mixLag({ id: 'R', predecessorId: 'S1', successorId: 'S2', type: pick(TYPES), lagDays: pick([0, 2, -1]) });
  return { tasks, seqs: [...seqs, rel] };
}

const PROFILES = ['ops', 'p6', 'msproject'] as const;
const optsFor = (base: typeof PROFILES[number]) => ({
  schedulingOptions: effectiveSchedulingOptions({ schedulingProfile: { baseId: base, id: base, name: '', overrides: {} } }),
  projectStartDate: '2026-06-01',
});
let opts = optsFor('ops');
function solveWith(tasks: Task[], expanded: Sequence[], cal: WorkCalendar) {
  let r;
  try {
    r = new CPMSolver(structuredClone(tasks.filter(isLeafTask)), expanded, cal, [DAY, HOUR], opts).solve();
  } catch (err) {
    return { thrown: String(err) };
  }
  foldSyntheticSequenceIds(r);
  const rows = [...r.tasks.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([id, t]) => `${id}:${t.earlyStart}|${t.earlyFinish}|${t.lateStart}|${t.lateFinish}|${t.totalFloat}|${t.freeFloat}`);
  return {
    error: r.error ?? null,
    rows,
    driving: [...new Set(r.drivingSequenceIds)].sort(),
    relFloat: r.sequenceFreeFloat?.R ?? null,
    seqFloat: Object.entries(r.sequenceFreeFloat ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    critical: r.criticalPaths,
    floatPaths: Object.entries(r.floatPathByTask ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    truncated: [...(r.truncatedLeadSequenceIds ?? [])].sort(),
  };
}

let pruned = 0, skipped = 0, prunedMixed = 0;
for (let rep = 0; rep < 900; rep++) {
  mixed = rep % 3 === 2;
  mixedUnits = mixed && rnd() < 0.3;
  const hours = rep % 3 === 1 || (mixed && rnd() < 0.5);
  const cal = hours ? HOUR : DAY;
  opts = optsFor(PROFILES[Math.floor(rep / 3) % 3]);
  const { tasks, seqs } = project(hours);
  const full = expandSummaryRelations(tasks, seqs);
  const nP = tasks.filter(t => t.parentId === 'S1').length;
  const nQ = tasks.filter(t => t.parentId === 'S2').length;
  const budget = nP * nQ - 1;
  const small = expandSummaryRelations(tasks, seqs, budget);
  if (small.droppedSequenceIds.includes('R')) { skipped++; continue; }
  pruned++;
  if (mixed) prunedMixed++;
  const a = solveWith(tasks, full.sequences, cal);
  const b = solveWith(tasks, small.sequences, cal);
  checks++;
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    if ('thrown' in a || 'thrown' in b) { diffs.push(`rep ${rep}: fout in één route: ${JSON.stringify(a).slice(0, 120)} / ${JSON.stringify(b).slice(0, 120)}`); continue; }
    const bad = a.rows.filter((row, i) => row !== b.rows[i]);
    diffs.push(`rep ${rep} (${mixed ? 'gemengd' : hours ? "uur" : "dag"}, ${PROFILES[Math.floor(rep / 3) % 3]}): ${bad.slice(0, 3).map(row => row + " ≠ " + b.rows[a.rows.indexOf(row)]).join(" ; ")} ${a.error ?? ''}/${b.error ?? ''} driving ${JSON.stringify(a.driving) === JSON.stringify(b.driving)} relFloat ${a.relFloat}/${b.relFloat}`);
  }
}
checks++;
if (pruned < 200) diffs.push(`te weinig snoeigevallen om iets te bewijzen: ${pruned} (overgeslagen ${skipped})`);
checks++;
if (prunedMixed < 20) diffs.push(`te weinig gemengde snoeigevallen: ${prunedMixed}`);

{
  const leaf = (id: string, parentId: string, dur: number, unit: 'days' | 'hours', durationType?: 'ELAPSEDTIME') => {
    const time = createDefaultTaskTime('2026-06-01', dur, unit as never, DAY) as Task['time'];
    if (durationType) time.durationType = durationType;
    return { id, name: id, description: '', wbsCode: '', taskType: 'CONSTRUCTION', status: 'NOT_STARTED', isMilestone: false,
      priority: 500, parentId, childIds: [], time, resourceIds: [] } as Task;
  };
  const summary = (id: string, childIds: string[]) => ({ ...leaf(id, '', 1, 'days'), parentId: null, childIds });
  const cases: { name: string; tasks: Task[]; seqs: Sequence[] }[] = [
    {
      name: 'dag- en uurblad met ELAPSEDTIME-lag, R met minuten-lag',
      tasks: [summary('S1', ['P0', 'P1']), summary('S2', ['Q6']), leaf('P0', 'S1', 1, 'days'), leaf('P1', 'S1', 8, 'hours'), leaf('Q6', 'S2', 2, 'days')],
      seqs: [
        { id: 'p', predecessorId: 'P0', successorId: 'P1', type: 'FINISH_START', lagDays: 0, lagUnit: 'ELAPSEDTIME' },
        { id: 'R', predecessorId: 'S1', successorId: 'S2', type: 'START_START', lagDays: 0, lagMinutes: 1200 },
      ],
    },
    {
      name: 'minuten-lag intern, ELAPSEDTIME-opvolger, R ELAPSEDTIME-SF',
      tasks: [summary('S1', ['P0', 'P3']), summary('S2', ['Q0', 'Q1']), leaf('P0', 'S1', 2, 'days'), leaf('P3', 'S1', 3, 'days'),
        leaf('Q0', 'S2', 2, 'days'), leaf('Q1', 'S2', 3, 'days', 'ELAPSEDTIME'), { ...leaf('END', '', 1, 'days', 'ELAPSEDTIME'), parentId: null }],
      seqs: [
        { id: 'p', predecessorId: 'P0', successorId: 'P3', type: 'FINISH_START', lagDays: 0, lagMinutes: 120 },
        { id: 'q', predecessorId: 'Q0', successorId: 'Q1', type: 'FINISH_START', lagDays: 0 },
        { id: 'R', predecessorId: 'S1', successorId: 'S2', type: 'START_FINISH', lagDays: 0, lagMinutes: 1200, lagUnit: 'ELAPSEDTIME' },
      ],
    },
  ];
  for (const base of PROFILES) {
    opts = optsFor(base);
    for (const c of cases) {
      const nP = c.tasks.filter(t => t.parentId === 'S1').length;
      const nQ = c.tasks.filter(t => t.parentId === 'S2').length;
      const small = expandSummaryRelations(c.tasks, c.seqs, nP * nQ - 1);
      checks++;
      if (small.droppedSequenceIds.includes('R')) continue;
      const a = solveWith(c.tasks, expandSummaryRelations(c.tasks, c.seqs).sequences, DAY);
      const b = solveWith(c.tasks, small.sequences, DAY);
      if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`vast geval (${base}) "${c.name}": gesnoeid ≠ volledig`);
    }
  }
}

{
  mixed = false;
  opts = optsFor('ops');
  const tasks: Task[] = [];
  const seqs: Sequence[] = [];
  const S1 = mk('F1', 1, null, false); const S2 = mk('F2', 1, null, false);
  for (const t of [S1, S2]) { t.manuallyScheduled = undefined; t.constraint = undefined; }
  tasks.push(S1, S2);
  for (const [parent, prefix] of [[S1, 'a'], [S2, 'b']] as const) {
    for (let i = 0; i < 300; i++) {
      const t = mk(`${prefix}${i}`, 2, parent.id, false);
      t.manuallyScheduled = undefined; t.constraint = undefined;
      tasks.push(t); parent.childIds.push(t.id);
      if (i > 0) seqs.push({ id: `${prefix}${i - 1}-${i}`, predecessorId: `${prefix}${i - 1}`, successorId: t.id, type: 'FINISH_START', lagDays: 0 });
    }
  }
  seqs.push({ id: 'fase', predecessorId: 'F1', successorId: 'F2', type: 'FINISH_START', lagDays: 0 });
  const res = expandSummaryRelations(tasks, seqs);
  checks++;
  if (res.droppedSequenceIds.includes('fase')) diffs.push('fase-relatie 300×300 wordt nog steeds gedropt');
  const r = new CPMSolver(tasks.filter(isLeafTask), res.sequences, DAY, [DAY], opts).solve();
  checks++;
  if ((r.tasks.get('b0')?.earlyStart ?? '') <= (r.tasks.get('a299')?.earlyFinish ?? '')) {
    diffs.push(`fase 2 start niet na fase 1: b0 ${r.tasks.get('b0')?.earlyStart} vs a299 ${r.tasks.get('a299')?.earlyFinish}`);
  }
}

if (diffs.length === 0) {
  console.log(`OK  summary-relation-prune: alle checks groen (${checks}; ${pruned} gesnoeid vergeleken waarvan ${prunedMixed} gemengd, ${skipped} niet snoeibaar)`);
  checkVoltooid();
  process.exit(0);
} else {
  console.log(`XX  summary-relation-prune: ${diffs.length} afwijking(en) van ${checks}`);
  for (const d of diffs.slice(0, 15)) console.log(`   - ${d}`);
  process.exit(1);
}
