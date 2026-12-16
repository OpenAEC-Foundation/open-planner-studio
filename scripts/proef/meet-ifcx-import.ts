import { performance } from 'node:perf_hooks';
import { writeIfcx } from '@/services/ifc/ifcx';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeXER } from '@/services/xer/xerWriter';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { openInStore } from './ifcAppRoute';
import { installDOMParser } from './xmldom-shim';

const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { ifcxInputWithoutXerArchive } = await import('@/state/ifcxGuard');
installDOMParser();
const CLOCK = new Date('2026-01-05T00:00:01Z');
const sizes = (process.env.OPS_MEET_SIZES ?? '1000,5000,10000').split(',').map(Number);
const reps = Number(process.env.OPS_MEET_REPS ?? 9);
const label = process.env.OPS_MEET_LABEL ?? 'revisie';

type Given = Parameters<typeof writeIfcx>[0];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const r1 = (x: number) => Math.round(x * 10) / 10;

async function opened(bytes: Uint8Array, name: string, recalculated: boolean): Promise<{ ifcx: Given; ifc: Given }> {
  const { store } = await openInStore(bytes, name, {});
  if (recalculated) store.getState().runCPM();
  const state = store.getState();
  const refs = state.ifcxReferences ?? {};
  const ifc = buildWriteIFCInput(state, 'planOnly') as Given;
  return { ifcx: { ...ifcxInputWithoutXerArchive({ ...ifc, ...refs } as never), ...refs } as Given, ifc };
}

for (const size of sizes) {
  const generated = generateBenchmarkProject(size, { seed: 0x5eed });
  const xer = writeXER({ project: generated.project, calendar: generated.calendar, calendars: [generated.calendar], tasks: generated.tasks,
    sequences: generated.sequences, resources: generated.resources, assignments: generated.assignments }).bytes;
  const mspdi = new TextEncoder().encode(writeMSPDI(generated.project, generated.calendar, generated.tasks, generated.sequences,
    generated.resources, generated.assignments, [generated.calendar]));
  for (const [source, bytes, name] of [['xer', xer, 'plan.xer'], ['mspdi', mspdi, 'plan.xml']] as const) {
    for (const recalculated of [false, true]) {
      const { ifcx, ifc } = await opened(bytes, name, recalculated);
      const saveIfcx: number[] = [], saveIfc: number[] = [];
      let refused: string | null = null;
      for (let rep = -1; rep < reps; rep++) {
        for (const which of rep % 2 === 0 ? ['ifcx', 'ifc'] : ['ifc', 'ifcx']) {
          const started = performance.now();
          if (which === 'ifcx') {
            try { writeIfcx(ifcx, CLOCK); } catch (error) { refused = String(error).slice(0, 200); }
          } else writeIFC(ifc);
          const ms = performance.now() - started;
          if (rep >= 0) (which === 'ifcx' ? saveIfcx : saveIfc).push(ms);
        }
      }
      console.log('IMPORT ' + JSON.stringify({
        label, size, source, phase: recalculated ? 'na F5' : 'na openen', tasks: ifcx.tasks.length,
        ifcxMs: r1(median(saveIfcx)), ifcMs: r1(median(saveIfc)), ratio: Math.round((median(saveIfcx) / median(saveIfc)) * 100) / 100,
        refused, ifcx: saveIfcx.map(r1), ifc: saveIfc.map(r1),
      }));
    }
  }
}
