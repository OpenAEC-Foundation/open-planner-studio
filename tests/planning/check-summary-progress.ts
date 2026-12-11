import './domStub';
import { useAppStore } from '@/state/appStore';
import { buildTaskColumnRegistry } from '@/engine/taskGrid/taskColumnRegistry';
import { planTaskCellEdit } from '@/engine/taskGrid/taskEditPlan';
import { buildTaskEditPlanEnvironment } from '@/state/gridTransaction';
import {
  computeDcmaAssessment, computeProgressCurve, computeProgressReport, computeScheduleHealth, computeWbsSummary,
  type ReportContext,
} from '@/engine/reports';
import { buildLogicIndex } from '@/engine/reports/logicIndex';
import { contextMenuBulk } from '@/components/canvas/contextMenuScope';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import type { CellEditIntent, TaskColumnContext } from '@/types/taskGrid';
import type { Task } from '@/types/task';
import { formatMeasuredDurationText } from '@/utils/taskDuration';
import { checkVoltooid } from './checkKit';

async function main(): Promise<void> {
  const diffs: string[] = [];
  let checks = 0;
  const J = (v: unknown) => JSON.stringify(v);
  function eq(label: string, got: unknown, want: unknown): void {
    checks++;
    if (J(got) !== J(want)) diffs.push(`${label}: verwacht ${J(want)}, kreeg ${J(got)}`);
  }
  function ok(label: string, condition: boolean, info = ''): void {
    checks++;
    if (!condition) diffs.push(`${label}${info ? ` (${info})` : ''}`);
  }
  function near(label: string, got: number, want: number, tol = 0.0006): void {
    checks++;
    if (!(Math.abs(got - want) <= tol)) diffs.push(`${label}: verwacht ≈${want}, kreeg ${got}`);
  }

  const S = () => useAppStore.getState();
  const task = (id: string): Task => S().tasks.find(t => t.id === id)!;
  const byName = (name: string): Task => S().tasks.find(t => t.name === name)!;
  const progressOf = (id: string) => ({ completion: task(id).time.completion, status: task(id).status });

  function markImportedManual(id: string): void {
    useAppStore.setState(state => { state.tasks.find(t => t.id === id)!.manuallyScheduled = true; });
  }

  function setTime(id: string, patch: Partial<Task['time']>): void {
    S().updateTask(id, { time: { ...task(id).time, ...patch } });
  }

  function reportContext(): ReportContext {
    const s = S();
    return {
      tasks: s.tasks, sequences: s.sequences, resources: s.resources, assignments: s.assignments,
      calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult, baseline: null,
      statusDate: s.project.statusDate, today: '2026-03-20',
      datesAsRecorded: s.datesAsRecorded,
    } as ReportContext;
  }
  function wbsCompletion(id: string): number {
    const row = computeWbsSummary(reportContext(), { maxLevel: 0, includeActivities: false }).rows.find(r => r.taskId === id);
    return row ? row.completion : NaN;
  }

  function reset() {
    S().newProject();
    S().setProject({ startDate: '2026-03-02', statusDate: '2026-03-31' });
    const P = S().addTask({ name: 'Fase' });
    const leaf = (name: string, dur: number, parentId: string) => {
      const id = S().addTask({ name, parentId });
      setTime(id, { scheduleDuration: dur });
      return id;
    };
    const K1 = leaf('K1', 5, P);
    const K2 = leaf('K2', 10, P);
    const K3 = leaf('K3', 5, P);
    const Q = S().addTask({ name: 'Subfase', parentId: P });
    const L1 = leaf('L1', 4, Q);
    S().runCPM();
    return { P, Q, K1, K2, K3, L1 };
  }

  {
    const ids = reset();
    eq('Vooraf: fase 0% niet gestart', progressOf(ids.P), { completion: 0, status: 'NOT_STARTED' });
    for (const id of [ids.K1, ids.K2, ids.K3, ids.L1]) S().setTaskProgress(id, 1);
    S().runCPM();
    eq('Alle kinderen 100% ⇒ fase 100% COMPLETED', progressOf(ids.P), { completion: 1, status: 'COMPLETED' });
    eq('Alle kinderen 100% ⇒ subfase 100% COMPLETED', progressOf(ids.Q), { completion: 1, status: 'COMPLETED' });
    eq('WBS-rapport zegt hetzelfde (fase)', wbsCompletion(ids.P), 1);

    for (const id of [ids.K1, ids.K2, ids.K3, ids.L1]) S().setTaskProgress(id, 0);
    S().runCPM();
    eq('Alle kinderen terug naar 0% (mét werkelijke start) ⇒ fase 0% STARTED', progressOf(ids.P), { completion: 0, status: 'STARTED' });
    for (const id of [ids.K1, ids.K2, ids.K3, ids.L1]) S().setActualStart(id, undefined);
    S().runCPM();
    eq('Ook de werkelijke starts gewist ⇒ fase 0% NOT_STARTED', progressOf(ids.P), { completion: 0, status: 'NOT_STARTED' });
  }

  {
    const ids = reset();
    S().setTaskProgress(ids.K1, 1);
    S().setTaskProgress(ids.K2, 0.4);
    S().setTaskProgress(ids.L1, 0.5);
    S().runCPM();
    near('Gemengd: fase = Σ(duur×%)/Σduur over de bladen', progressOf(ids.P).completion, 11 / 24);
    eq('Gemengd: fase status STARTED', progressOf(ids.P).status, 'STARTED');
    eq('Gemengd: fase-waarde = WBS-rapport, exact', progressOf(ids.P).completion, wbsCompletion(ids.P));
    eq('Gemengd: subfase 50% STARTED', progressOf(ids.Q), { completion: 0.5, status: 'STARTED' });
    eq('Gemengd: subfase-waarde = WBS-rapport, exact', progressOf(ids.Q).completion, wbsCompletion(ids.Q));

    const ids2 = reset();
    ok('Werkelijke start op een blad wordt geaccepteerd', S().setActualStart(ids2.K3, '2026-03-02'));
    S().runCPM();
    eq('Blad gestart op 0% ⇒ fase 0% STARTED', progressOf(ids2.P), { completion: 0, status: 'STARTED' });
  }

  {
    const ids = reset();
    S().setTaskProgress(ids.K1, 1);
    markImportedManual(ids.P);
    S().updateTask(ids.P, { status: 'STARTED' });
    setTime(ids.P, { completion: 0.62 });
    S().runCPM();
    eq('Handmatige fase: opgeslagen voortgang blijft staan', progressOf(ids.P), { completion: 0.62, status: 'STARTED' });
    eq('Handmatige fase: WBS-rapport toont dezelfde opgeslagen waarde', wbsCompletion(ids.P), 0.62);
    near('Automatische subfase eronder rolt wél op', progressOf(ids.Q).completion, 0);
  }

  {
    const ids = reset();
    S().setTaskProgress(ids.K1, 0.5);
    S().runCPM();
    const before = J(S().tasks);
    const accepted = S().setTaskProgress(ids.P, 1) as unknown;
    eq('setTaskProgress op een fase wordt geweigerd', accepted, false);
    eq('setTaskProgress op een fase verandert niets', J(S().tasks) === before, true);
    eq('setActualStart op een fase wordt geweigerd', S().setActualStart(ids.P, '2026-03-03'), false);
    eq('setActualFinish op een fase wordt geweigerd', S().setActualFinish(ids.P, '2026-03-10'), false);
    eq('Geweigerde actuals veranderen niets', J(S().tasks) === before, true);

    const registry = buildTaskColumnRegistry({ projectId: 'sp', activityCodeTypes: [], customFieldDefs: [], baselines: [] });
    const ctx = {} as TaskColumnContext;
    for (const id of ['task.status', 'task.time.completion', 'task.time.actualStart', 'task.time.actualFinish',
      'task.time.actualDuration', 'task.time.remainingTime']) {
      const d = registry.find(x => String(x.id) === id)!;
      const ro = (t: Task) => typeof d.readOnly === 'function' ? d.readOnly(t, ctx) : d.readOnly;
      eq(`Raster: ${id} alleen-lezen op een fase`, ro(task(ids.P)), true);
      eq(`Raster: ${id} bewerkbaar op een blad`, ro(task(ids.K1)), false);
      eq(`Raster: ${id} geeft de reden "summaryProgress"`, d.readOnlyReason?.(task(ids.P), ctx), 'summaryProgress');
    }

    const edit = (columnId: string, value: unknown): CellEditIntent => ({
      kind: 'cell-edit', taskId: ids.P, columnId: columnId as CellEditIntent['columnId'], route: 'task-progress', value,
    });
    const grid = S().runGridMutation([edit('task.time.completion', 1)]);
    eq('Raster-transactie: voortgang op een fase geweigerd', grid.ok, false);
    eq('Raster-transactie: met de reden summaryProgress', grid.ok ? null : grid.errors[0]?.code, 'summaryProgress');
    eq('Raster-transactie: niets gewijzigd', J(S().tasks) === before, true);
    const planned = planTaskCellEdit(task(ids.P), edit('task.status', 'COMPLETED'), buildTaskEditPlanEnvironment(S(), task(ids.P)));
    eq('Celplanner (ook voor plakken/import): status op een fase geweigerd', planned.ok ? null : planned.errors[0]?.code, 'summaryProgress');
  }

  {
    const ids = reset();
    S().selectTask(ids.P, false);
    const beforeP = progressOf(ids.P);
    contextMenuBulk.setProgress(ids.P, 1);
    eq('Contextmenu: alle bladtaken onder de fase op 100%',
      [ids.K1, ids.K2, ids.K3, ids.L1].map(id => task(id).time.completion), [1, 1, 1, 1]);
    eq('Contextmenu: de fase zelf krijgt géén eigen voortgang (tot F5)', progressOf(ids.P), beforeP);
    S().runCPM();
    eq('Contextmenu + F5: fase 100% COMPLETED', progressOf(ids.P), { completion: 1, status: 'COMPLETED' });
    S().undo();
    eq('Contextmenu is één undo-stap', [ids.K1, ids.K2, ids.K3, ids.L1].map(id => task(id).time.completion), [0, 0, 0, 0]);
  }

  {
    const ids = reset();
    S().setTaskProgress(ids.K1, 1);
    S().setTaskProgress(ids.K2, 1);
    S().setTaskProgress(ids.K3, 1);
    S().setTaskProgress(ids.L1, 1);
    S().runCPM();
    S().updateTask(ids.P, { status: 'STARTED' });
    setTime(ids.P, { completion: 0.62, actualFinish: undefined, earlyFinish: '2026-03-20' });
    setTime(ids.K3, { earlyStart: '2026-03-16', earlyFinish: '2026-03-20' });
    const oldFile = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
    const rawOld = readIFC(oldFile).tasks.find(t => t.name === 'Fase')!;
    eq('Fixture: het bestand draagt de bevroren fasewaarde', [rawOld.time.completion, rawOld.status], [0.62, 'STARTED']);

    S().applyLoadedProject(readIFC(oldFile), { filePath: null, recompute: true });
    eq('Openen: de fase krijgt de afgeleide voortgang, niet de bevroren bestandswaarde',
      { completion: byName('Fase').time.completion, status: byName('Fase').status }, { completion: 1, status: 'COMPLETED' });
    const resaved = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Fase')!;
    eq('Openen + opslaan: het bestand draagt nu de afgeleide waarde', [resaved.time.completion, resaved.status], [1, 'COMPLETED']);

    ok('Fixture (buiten de modus opgeslagen): openen vergeet de opgeslagen datums', S().recordedDates === null && !S().datesAsRecorded);
    S().applyLoadedProject({ ...readIFC(oldFile), recordedSourceFormat: 'mspdi', importPristine: true }, { filePath: null, recompute: true });
    ok('Fixture (onbewerkt): opent in "datums zoals opgeslagen"', S().datesAsRecorded);
    eq('"Datums zoals opgeslagen": de fase toont haar opgeslagen voortgang',
      { completion: byName('Fase').time.completion, status: byName('Fase').status }, { completion: 0.62, status: 'STARTED' });
    eq('"Datums zoals opgeslagen": WBS-rapport volgt de opgeslagen waarde', wbsCompletion(byName('Fase').id), 0.62);
    S().runCPM();
    eq('Herberekenen verlaat de modus: weer afgeleid',
      { completion: byName('Fase').time.completion, status: byName('Fase').status }, { completion: 1, status: 'COMPLETED' });
  }

  {
    const hourLeaf = (name: string, minutes: number, parentId: string): string => {
      const id = S().addTask({ name, parentId });
      setTime(id, { durationUnit: 'hours', durationMinutes: minutes, scheduleDuration: minutes / 480 });
      return id;
    };
    const exactProject = (): void => {
      S().newProject();
      S().setProject({ startDate: '2026-06-01', statusDate: '2026-06-03' });
    };

    exactProject();
    const fundering = S().addTask({ name: 'Fundering' });
    const graven = hourLeaf('Graven', 6 * 60, fundering);
    const storten = hourLeaf('Storten', 60, fundering);
    S().runCPM();
    S().setTaskProgress(graven, 1);
    S().runCPM();
    eq('Exact gewicht: 0,75 d klaar van 0,875 d (niet 0,8 van 0,9), onafgerond opgeslagen', task(fundering).time.completion, 0.75 / 0.875);
    const rows = computeWbsSummary(reportContext(), { maxLevel: 0, includeActivities: true }).rows;
    eq('Exact gewicht: WBS-samenvatting rekent hetzelfde', rows.find(r => r.taskId === fundering)!.completion, 0.75 / 0.875);
    const stortRow = rows.find(r => r.taskId === storten)!;
    eq('Exact gewicht: WBS-duurkolom toont de gemeten duur', formatMeasuredDurationText(stortRow.duration!, stortRow.hoursPerDay), '1h');

    exactProject();
    const fase = S().addTask({ name: 'Fase' });
    const kort = hourLeaf('Korte klus', 20, fase);
    const dag = hourLeaf('Dag werk', 8 * 60, fase);
    S().runCPM();
    S().setTaskProgress(kort, 1);
    S().runCPM();
    near('Exact gewicht: 20 min klaar + 8 u niet gestart = 4%', task(fase).time.completion, 0.04, 1e-9);
    const report = computeProgressReport(reportContext(), { period: { preset: 'last2Weeks' }, nearCriticalDays: 5 });
    near('Exact gewicht: voortgangsrapport weegt de korte klus mee', report.summary.actualPct, 4, 0.05);
    const curve = computeProgressCurve(reportContext());
    eq('Exact gewicht: voortgangscurve telt de korte klus mee', curve.weightedTasks, 2);
    near('Exact gewicht: voortgangscurve werkelijk 4%', curve.actualPct, 4, 0.05);

    const ploeg = S().addResource({ name: 'Ploeg', type: 'CREW', description: '', maxUnits: 1 });
    S().assignResource(dag, ploeg, 1);
    S().setTaskProgress(kort, 0);
    S().runCPM();
    const health = computeScheduleHealth(reportContext(), { highFloatDays: 44, longDurationDays: 44, lagDays: 10, nearCriticalDays: 5 });
    eq('Exact gewicht: gezondheid meldt de korte klus zonder resource',
      health.checks.find(c => c.id === 'missingResource')?.items.map(i => i.taskId), [kort]);
    const dcma = computeDcmaAssessment(reportContext(), buildLogicIndex(reportContext()));
    eq('Exact gewicht: DCMA-resourcetoets telt de korte klus', dcma.metrics.find(m => m.id === 'resources')?.count, 1);

    exactProject();
    const verstreken = S().addTask({ name: 'Verstreken' });
    const inDagen = S().addTask({ name: 'Uitharden in dagen', parentId: verstreken });
    setTime(inDagen, { durationType: 'ELAPSEDTIME', durationUnit: 'days', scheduleDuration: 0.0125 });
    const inUren = S().addTask({ name: 'Uitharden in uren', parentId: verstreken });
    setTime(inUren, { durationType: 'ELAPSEDTIME', durationUnit: 'hours', durationMinutes: 18, scheduleDuration: 18 / 1440 });
    S().runCPM();
    S().setTaskProgress(inDagen, 1);
    S().runCPM();
    near('Exact gewicht: 0,0125 verstreken dag en 18 verstreken minuten wegen gelijk', task(verstreken).time.completion, 0.5, 1e-9);

    exactProject();
    const lang = S().addTask({ name: 'Bijna klaar' });
    const lange = S().addTask({ name: 'Lange taak', parentId: lang });
    setTime(lange, { scheduleDuration: 110 });
    hourLeaf('Laatste klus', 25, lang);
    S().runCPM();
    S().setTaskProgress(lange, 1);
    S().runCPM();
    const bijna = task(lang);
    ok('Exact gewicht: 99,95% blijft onder 1', bijna.time.completion < 1 && bijna.time.completion > 0.9995, String(bijna.time.completion));
    eq('Exact gewicht: 99,95% is gestart, niet voltooid', bijna.status, 'STARTED');
    const herlezen = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Bijna klaar')!;
    eq('Exact gewicht: IFC bewaart de exacte fasevoortgang', [herlezen.time.completion, herlezen.status], [bijna.time.completion, 'STARTED']);

    S().newProject();
    S().setProject({ startDate: '2026-06-08', statusDate: '2026-06-08' });
    const bl = S().addTask({ name: 'Baselinefase' });
    const korter = hourLeaf('Korter gemaakt', 16 * 60, bl);
    S().runCPM();
    const blId = S().saveBaseline('B0');
    setTime(korter, { durationMinutes: 15 * 60 + 45, scheduleDuration: 945 / 480 });
    S().runCPM();
    const baseline = S().baselines.find(b => b.id === blId) ?? null;
    const blReport = computeProgressReport({ ...reportContext(), baseline }, { period: { preset: 'last2Weeks' }, nearCriticalDays: 5 });
    near('Exact gewicht: gepland volgt de baselinespanne, niet de ingekorte duur', blReport.summary.plannedPct, 50, 0.05);
    near('Exact gewicht: de curve geeft hetzelfde gepland', computeProgressCurve({ ...reportContext(), baseline }).plannedPct, 50, 0.05);
  }

  if (diffs.length === 0) {
    console.log(`OK  verzameltaak-voortgang (afgeleid, alleen-lezen): ${checks} controles groen`);
  } else {
    for (const diff of diffs) console.log(`XX  ${diff}`);
    console.log(`XX  verzameltaak-voortgang (afgeleid, alleen-lezen): ${diffs.length}/${checks} controles rood`);
    process.exit(1);
  }
  checkVoltooid();
}

await main();
