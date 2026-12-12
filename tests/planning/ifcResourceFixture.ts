export const costResource = { id: 'toets-kosten', name: 'Toetskosten', description: '', type: 'COST', maxUnits: 1 } as const;
export const unusedResource = { id: 'toets-los', name: 'Toetsmachine', description: '', type: 'EQUIPMENT', maxUnits: 2 } as const;

export async function resourceFixture(relationId: number) {
  const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
  const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
  const { solveOptionsFor, projectDurationUnit } = await import('@/engine/scheduler/solveInput');
  const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
  const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
  const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  data.resources.push({ ...costResource }, { ...unusedResource });
  data.assignments.push({ id: 'toets-toewijzing', taskId: 'bm-leaf-1', resourceId: costResource.id, unitsPerDay: 1, costAmount: 25 });
  const loaded = data.assignments.find(item => item.resourceId !== costResource.id)!;
  loaded.curve = 'FRONT_LOADED';
  const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar],
    summaryDurationUnit: projectDurationUnit(data.project) });
  const date = new Date();
  const native = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000)).content;
  const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
  const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const guid = String(relationId).padStart(22, '0');
  const relation = `#${relationId}=IFCRELASSIGNSTORESOURCE('${guid}',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
  const bytes = new TextEncoder().encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));
  return { bytes, relation, date, stepResource };
}
