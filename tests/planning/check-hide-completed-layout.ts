import './domStub';
import { useAppStore } from '@/state/appStore';
import { builtinLayouts } from '@/components/viewControls/builtinLayouts';
import { HIDE_COMPLETED_LAYOUT_ID, RESOURCE_DIAGRAM_LAYOUT_ID, isBuiltinLayoutId, isFilterOnlyLayout } from '@/engine/view/layoutPresets';
import { computeViewRows } from '@/engine/view/visibleRows';
import { readXER } from '@/services/xer/xerReader';
import { isMultiDocumentImport } from '@/services/importTypes';
import { createCheckKit } from './checkKit';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';

const { eq, finish } = createCheckKit();
const S = () => useAppStore.getState();

const layouts = builtinLayouts(key => String(key));
const hideCompleted = layouts.find(layout => layout.id === HIDE_COMPLETED_LAYOUT_ID)!;
const resourceDiagram = layouts.find(layout => layout.id === RESOURCE_DIAGRAM_LAYOUT_ID)!;
eq('Voltooide verbergen is een meegeleverde layout', isBuiltinLayoutId(hideCompleted.id), true);
eq('Voltooide verbergen legt alleen een filter vast', isFilterOnlyLayout(hideCompleted), true);
eq('de naam komt uit de vertaling', hideCompleted.name, 'view.layout.builtinHideCompleted');

S().newProject();
const done = S().addTask({ name: 'Fundering klaar' });
const phase = S().addTask({ name: 'Casco' });
const halfway = S().addTask({ name: 'Wanden', parentId: phase });
const phaseDone = S().addTask({ name: 'Kolommen', parentId: phase });
const finishedPhase = S().addTask({ name: 'Grondwerk' });
const finishedChild = S().addTask({ name: 'Ontgraven', parentId: finishedPhase });
S().addTask({ name: 'Gevel' });

useAppStore.setState(state => ({
  tasks: state.tasks.map(task => {
    const finished = task.id === done || task.id === phaseDone || task.id === finishedChild;
    const completion = finished ? 1 : task.id === halfway ? 0.5 : 0;
    const status = finished ? 'COMPLETED' as const : task.id === halfway ? 'STARTED' as const : 'NOT_STARTED' as const;
    return { ...task, status, time: { ...task.time, completion } };
  }),
}));
S().recomputeViewRows();

const shown = () => S().viewRows.flatMap(row => (row.kind === 'task' ? [row.task.name] : []));
const dimmed = () => S().viewRows.flatMap(row => (row.kind === 'task' && row.dimmed ? [row.task.name] : []));
eq('zonder layout staat alles in beeld', shown(), ['Fundering klaar', 'Casco', 'Wanden', 'Kolommen', 'Grondwerk', 'Ontgraven', 'Gevel']);

S().toggleLayout(hideCompleted);
eq('voltooide bladtaken en een fase zonder open werk verdwijnen', shown(), ['Casco', 'Wanden', 'Gevel']);
eq('de fase met open werk blijft als grijze ouder staan', dimmed(), ['Casco']);
eq('de layoutknop staat aan', S().view.filter, hideCompleted.filter);

S().toggleLayout(resourceDiagram);
eq('samen met het resourcediagram blijft het filter staan', S().view.filter, hideCompleted.filter);
eq('en groepeert het resourcediagram', S().view.group, resourceDiagram.group);
S().toggleLayout(resourceDiagram);

S().toggleLayout(hideCompleted);
eq('nogmaals klikken brengt alle taken terug', shown(), ['Fundering klaar', 'Casco', 'Wanden', 'Kolommen', 'Grondwerk', 'Ontgraven', 'Gevel']);
eq('en het filter van vóór de klik', S().view.filter, null);

const xer = readXER(new TextEncoder().encode([
  'ERMHDR\t23.12\t2026-08-01\t\t\t\t\t\tEUR',
  '%T\tPROJECT',
  '%F\tproj_id\tproj_short_name\tclndr_id\tlast_recalc_date',
  '%R\tP1\tLopend op 100 %\tC1\t2026-08-10 08:00',
  '%T\tCALENDAR',
  '%F\tclndr_id\tclndr_name\tproj_id\tclndr_type\tday_hr_cnt\tweek_hr_cnt\tclndr_data',
  '%R\tC1\tWerkweek\tP1\tCA_Project\t8\t40\t',
  '%T\tTASK',
  '%F\ttask_id\tproj_id\tclndr_id\ttask_code\ttask_name\ttask_type\tstatus_code\tcomplete_pct_type\tphys_complete_pct\ttarget_drtn_hr_cnt\tremain_drtn_hr_cnt\ttarget_start_date\ttarget_end_date\tact_start_date\tact_end_date',
  '%R\tT1\tP1\tC1\tA1\tMetselwerk\tTT_Task\tTK_Active\tCP_Phys\t100\t80\t32\t2026-08-03 08:00\t2026-08-14 16:00\t2026-08-03 08:00\t',
  '%R\tT2\tP1\tC1\tA2\tFundering\tTT_Task\tTK_Complete\tCP_Phys\t100\t40\t0\t2026-07-27 08:00\t2026-07-31 16:00\t2026-07-27 08:00\t2026-07-31 16:00',
  '%E',
].join('\n')));
if (isMultiDocumentImport(xer)) throw new Error('De fixture gaf meerdere documenten terug');
const imported = xer.tasks.filter(task => !task.isSummary);
const metselwerk = imported.find(task => task.name === 'Metselwerk')!;
eq('XER: lopend met 100 % fysieke voortgang en restduur', [metselwerk.status, metselwerk.time.completion], ['STARTED', 1]);
const importedRows = computeViewRows(xer.tasks, {
  filter: hideCompleted.filter ?? null, group: [], sort: [], collapsedTaskIds: new Set(), collapsedGroupKeys: new Set(),
}, { activityCodeTypes: [], customFieldDefs: [], resources: [], assignments: [], calendar: createDefaultCalendar(2026), calendars: [], noneLabel: '-' });
eq('XER: Voltooide verbergen houdt lopend werk op 100 % in beeld en in het rapport',
  importedRows.flatMap(row => (row.kind === 'task' && !row.task.isSummary ? [row.task.name] : [])), ['Metselwerk']);

finish('hide-completed-layout');
