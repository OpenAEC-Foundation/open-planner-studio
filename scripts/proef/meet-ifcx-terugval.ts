import { performance } from 'node:perf_hooks';
import { Session } from 'node:inspector/promises';
import { writeIfcx } from '@/services/ifc/ifcx';
import { writeIfcxRoute } from '@/services/ifc/ifcx/ifcxWriter';
import { outsideDirectClass } from '@/services/ifc/ifcx/directPlanning';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeXER } from '@/services/xer/xerWriter';
import { openInStore } from './ifcAppRoute';
import { installDOMParser } from './xmldom-shim';

const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { ifcxInputWithoutXerArchive } = await import('@/state/ifcxGuard');
installDOMParser();
const CLOCK = new Date('2026-01-05T00:00:01Z');
const sizes = (process.env.OPS_MEET_SIZES ?? '1000,5000,10000').split(',').map(Number);
const reps = Number(process.env.OPS_MEET_REPS ?? 9);
const label = process.env.OPS_MEET_LABEL ?? 'revisie';
const countCalls = process.env.OPS_MEET_CALLS === '1';
const session = new Session();
if (countCalls) {
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
}
async function calls(run: () => unknown): Promise<{ total: number; view: number }> {
  await session.post('Profiler.takePreciseCoverage');
  run();
  const { result } = await session.post('Profiler.takePreciseCoverage');
  let total = 0, view = 0;
  for (const script of result) for (const fn of script.functions) {
    const count = fn.ranges[0]?.count ?? 0;
    total += count;
    if (/^minuteModelWriteView\d*$/.test(fn.functionName)) view += count;
  }
  return { total, view };
}

type Given = Parameters<typeof writeIfcx>[0];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const r1 = (x: number) => Math.round(x * 10) / 10;

for (const size of sizes) {
  const generated = generateBenchmarkProject(size, { seed: 0x5eed });
  const cases: [string, Given][] = [];
  {
    const { store } = await openInStore(new TextEncoder().encode(writeIFC(generated)), 'plan.ifc', {});
    store.getState().runCPM();
    const s = store.getState();
    const given = { ...buildWriteIFCInput(s, 'planOnly'), ...(s.ifcxReferences ?? {}) } as Given;
    cases.push(['direct', given]);
    cases.push(['lege-uitzonderingen', { ...given, calendar: { ...given.calendar, workingExceptions: [] } }]);
    cases.push(['kalender-met-ploeg', { ...given, calendar: { ...given.calendar, shift: 'FIRST' } }]);
  }
  {
    const xer = writeXER({ project: generated.project, calendar: generated.calendar, calendars: [generated.calendar], tasks: generated.tasks,
      sequences: generated.sequences, resources: generated.resources, assignments: generated.assignments });
    const { store } = await openInStore(xer.bytes, 'plan.xer', {});
    store.getState().runCPM();
    const s = store.getState();
    const refs = s.ifcxReferences ?? {};
    cases.push(['xer-import', { ...ifcxInputWithoutXerArchive({ ...buildWriteIFCInput(s, 'planOnly'), ...refs } as never), ...refs } as Given]);
  }
  for (const [name, given] of cases) {
    if (countCalls) {
      writeIfcx(given, CLOCK);
      const saved = await calls(() => writeIfcx(given, CLOCK));
      const stepped = await calls(() => writeIfcxRoute('step', given, CLOCK, true));
      console.log('AANROEPEN ' + JSON.stringify({ label, size, case: name, save: saved, step: stepped, extra: saved.total - stepped.total }));
      continue;
    }
    const save: number[] = [], step: number[] = [];
    let cold = 0;
    for (let rep = -1; rep < reps; rep++) {
      const order = rep % 2 === 0 ? ['save', 'step'] : ['step', 'save'];
      for (const which of order) {
        const t = performance.now();
        if (which === 'save') writeIfcx(given, CLOCK);
        else writeIfcxRoute('step', given, CLOCK, true);
        const ms = performance.now() - t;
        if (rep < 0) { if (which === 'save' && cold === 0) cold = ms; continue; }
        (which === 'save' ? save : step).push(ms);
      }
    }
    console.log('TERUGVAL ' + JSON.stringify({ label, size, case: name, tasks: given.tasks.length, outside: outsideDirectClass(given as never) ?? null,
      saveMs: r1(median(save)), stepMs: r1(median(step)), deltaMs: r1(median(save) - median(step)), firstSaveMs: r1(cold),
      save: save.map(r1), step: step.map(r1) }));
  }
}
