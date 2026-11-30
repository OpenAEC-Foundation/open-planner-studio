import './domStub';
import { useAppStore } from '@/state/appStore';
import { builtinLayouts } from '@/components/viewControls/builtinLayouts';
import { HIDE_COMPLETED_LAYOUT_ID, RESOURCE_DIAGRAM_LAYOUT_ID, isBuiltinLayoutId, isFilterOnlyLayout } from '@/engine/view/layoutPresets';
import { createCheckKit } from './checkKit';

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
    const completion = task.id === done || task.id === phaseDone || task.id === finishedChild ? 1
      : task.id === halfway ? 0.5 : 0;
    return { ...task, time: { ...task.time, completion } };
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

finish('hide-completed-layout');
