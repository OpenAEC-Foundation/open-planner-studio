import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen } from './scanNaOpenen';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedTaskRename } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { writeVerifiedTaskTimes } = await import('@/services/ifc/foreign/mergeTaskTimeVerification');
const { writeVerifiedTaskStructure, writeVerifiedPlanning } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { writeVerifiedRelations } = await import('@/services/ifc/foreign/mergeRelationVerification');
const { writeVerifiedResources } = await import('@/services/ifc/foreign/mergeResourceVerification');
const { writeVerifiedCalendars } = await import('@/services/ifc/foreign/mergeCalendarVerification');
const { writeVerifiedProjectSettings } = await import('@/services/ifc/foreign/mergeProjectSettingsVerification');
const { stampVerifiedPlanning } = await import('@/services/ifc/foreign/ownedPlanningStamp');

const size = Number(process.env.OPS_PROFIEL_TAKEN ?? 1000);
const rounds = Number(process.env.OPS_PROFIEL_RONDES ?? 5);
const date = new Date();
const data = generateBenchmarkProject(size, { seed: 0x5eed });
const extra = { ...data.calendar, id: 'toets-kalender', name: 'Toetskalender' };
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0), data.sequences, data.calendar, [data.calendar, extra],
  solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar, extra] });
const native = writeIFCWithChoices({ ...data, resourceCalendars: [extra] }, new Date(date.getTime() - 3_600_000)).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#9900000=IFCRELASSIGNSTORESOURCE('0000000000000009900000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const bytes = new TextEncoder().encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));
type Store = ReturnType<typeof createAppStoreContext>['store'];
const leaves = data.tasks.filter(task => !task.childIds.length).map(task => task.id);
const kinds: Array<[string, (store: Store) => void]> = [
  ['rename', store => store.getState().updateTask(leaves[2], { name: 'Hernoemd' })],
  ['task-time', store => { const t = store.getState().tasks.find(x => x.id === leaves[2])!; store.getState().updateTask(t.id, { duration: t.duration + 1 }); }],
  ['move', store => { const s = store.getState(); const t = s.tasks.find(x => x.id === leaves[3])!; const p = s.tasks.find(x => x.childIds.length && x.id !== t.parentId)!; s.moveTask(t.id, p.id, 0); }],
  ['add', store => { store.getState().addTask({ name: 'Nieuwe stap', position: { anchorId: leaves[3], where: 'below' } }); }],
  ['relation', store => { store.getState().addSequence({ predecessorId: leaves[4], successorId: leaves[5], type: 'START_START', lagDays: 2.5 }); }],
  ['resource', store => { store.getState().updateResource(store.getState().resources[0].id, { costPerHour: 91.25 }); }],
  ['calendar', store => { const c = store.getState().calendars.find(c => c.name === extra.name)!; store.getState().updateCalendar(c.id, {
    workingExceptions: [{ name: 'Extra werk', startDate: '2026-03-07', endDate: '2026-03-07', bands: [{ start: 540, end: 660 }] }] }); }],
  ['project-settings', store => { store.getState().setProject({ defaultTaskDurationUnit: 'hours' }); }],
  ['planning', () => {}],
];
let last = 0;
let stages: Array<[string, number]> = [];
(globalThis as unknown as { __OPS_STAGE__: (label: string) => void }).__OPS_STAGE__ = label => {
  const now = performance.now(); stages.push([label, now - last]); last = now;
};
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
for (const [kind, edit] of kinds) {
  const totals: number[] = [], plain: number[] = [];
  const stageRuns = new Map<string, number[]>();
  let checked: string | undefined;
  for (let round = 0; round <= rounds; round++) {
    reseed(804);
    const { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'profiel.ifc', content: '', bytes, ref: null });
    await settledAfterOpen(store);
    let source = store.getState().ifcSource!;
    let cached = nativeRenameIndex(source)!;
    let proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as typeof source;
    if (kind === 'planning') {
      store.getState().addTask({ name: 'Eerste stap', position: { anchorId: leaves[3], where: 'below' } });
      const first = taskSaveIntent(proven.opened!, buildWriteIFCInput(store.getState(), 'merge'));
      if (first?.kind !== 'task-structure') throw new Error('geen eerste structuurbewerking');
      const stamped = await stampVerifiedPlanning((await writeVerifiedTaskStructure(proven, cached, first.edit))!);
      proven = stamped.prepared.source; cached = stamped.index; source = proven;
      store.getState().updateTask(leaves[2], { name: 'Gewijzigde naam' });
      store.getState().setProject({ name: 'Andere naam' });
    } else edit(store);
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const intent = taskSaveIntent(proven.opened!, input);
    stages = []; last = performance.now();
    const start = performance.now();
    const written = kind === 'planning' ? await writeVerifiedPlanning(proven, cached, input)
      : intent?.kind === 'rename' ? await writeVerifiedTaskRename(proven, cached, intent.edit)
        : intent?.kind === 'task-time' ? await writeVerifiedTaskTimes(proven, cached, intent.edits)
          : intent?.kind === 'task-structure' ? await writeVerifiedTaskStructure(proven, cached, intent.edit)
            : intent?.kind === 'relations' ? await writeVerifiedRelations(proven, cached, intent.edit)
              : intent?.kind === 'resources' ? await writeVerifiedResources(proven, cached, intent.edit)
                : intent?.kind === 'calendars' ? await writeVerifiedCalendars(proven, cached, intent.edit)
                  : intent?.kind === 'project-settings' ? await writeVerifiedProjectSettings(proven, cached, intent.edit)
                    : undefined;
    const total = performance.now() - start;
    const plainStart = performance.now();
    writeIFCWithChoices(input, new Date());
    const plainMs = performance.now() - plainStart;
    checked = written?.prepared.source.renameProof?.checked ?? `geweigerd (${intent?.kind ?? 'geen intentie'})`;
    if (round === 0) continue;
    totals.push(total); plain.push(plainMs);
    for (const [label, ms] of stages) stageRuns.set(label, [...(stageRuns.get(label) ?? []), ms]);
  }
  const stageText = [...stageRuns].map(([label, values]) => `${label} ${median(values).toFixed(1)}`).join(' | ');
  console.log(`PROFIEL ${JSON.stringify({ size, kind, checked, routeMs: +median(totals).toFixed(1), writerMs: +median(plain).toFixed(1),
    stages: stageText })}`);
}
checkVoltooid();
