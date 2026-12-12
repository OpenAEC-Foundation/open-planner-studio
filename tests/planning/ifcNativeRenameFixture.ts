import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { applyCpmResult } from '@/engine/scheduler/applyCpmResult';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { solveOptionsFor, projectDurationUnit } from '@/engine/scheduler/solveInput';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFCWithChoices } from '@/services/ifc/ifcWriter';

export function nativeRenameFixture() {
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar],
    summaryDurationUnit: projectDurationUnit(data.project) });
  const native = writeIFCWithChoices(data, new Date('2026-01-05T00:00:01Z')).content;
  const task = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
  const resource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const tail = native.lastIndexOf('ENDSEC;');
  const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${task}),$,#${resource});\n`;
  return { data, bytes: new TextEncoder().encode(native.slice(0, tail) + relation + native.slice(tail)) };
}
