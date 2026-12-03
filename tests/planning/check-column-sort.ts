import './domShim';
import { createCheckKit } from './checkKit';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { applyColumnSort, columnSortState, sortFieldsByColumn } from '@/engine/view/columnSort';
import { sortTasks, type ViewContext } from '@/engine/view/visibleRows';
import type { FieldRef, SortLevel } from '@/types/view';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';

const { eq, finish } = createCheckKit();

const name: FieldRef = { src: 'builtin', key: 'name' };
const start: FieldRef = { src: 'builtin', key: 'start' };
const code: FieldRef = { src: 'activityCode', typeId: 'fase' };
const otherCode: FieldRef = { src: 'activityCode', typeId: 'zone' };

const byColumn = sortFieldsByColumn([name, start, code, { src: 'resource' }, { src: 'resourceType' }], 'p1');
eq('naamkolom sorteert op naam', byColumn.get('task.name' as never), name);
eq('startkolom sorteert op start', byColumn.get('task.time.start' as never), start);
eq('resourcekolom sorteert op resource', byColumn.get('assignment.resources' as never), { src: 'resource' });
eq('resourcetype heeft geen kolom', [...byColumn.values()].some(f => f.src === 'resourceType'), false);
eq('activiteitscode heeft haar eigen kolom', [...byColumn.values()].filter(f => f.src === 'activityCode').length, 1);
eq('kolom zonder sorteerveld ontbreekt', byColumn.has('task.notes' as never), false);

const none: SortLevel[] = [];
const asc = applyColumnSort(none, name, 'toggle');
eq('eerste klik sorteert oplopend', asc, [{ field: name, dir: 'asc' }]);
const desc = applyColumnSort(asc, name, 'toggle');
eq('tweede klik sorteert aflopend', desc, [{ field: name, dir: 'desc' }]);
eq('derde klik wist de sortering', applyColumnSort(desc, name, 'toggle'), []);
eq('klik op een andere kolom vervangt de sortering', applyColumnSort(desc, start, 'toggle'), [{ field: start, dir: 'asc' }]);

const two: SortLevel[] = [{ field: start, dir: 'asc' }, { field: name, dir: 'desc' }];
eq('klik op een kolom uit meerdere niveaus begint oplopend op die kolom alleen', applyColumnSort(two, name, 'toggle'), [{ field: name, dir: 'asc' }]);
eq('shift-klik voegt een niveau toe', applyColumnSort(asc, code, 'add'), [{ field: name, dir: 'asc' }, { field: code, dir: 'asc' }]);
eq('shift-klik keert een bestaand niveau om', applyColumnSort(two, start, 'add'), [{ field: start, dir: 'desc' }, { field: name, dir: 'desc' }]);
eq('shift-klik op een aflopend niveau haalt het weg', applyColumnSort(two, name, 'add'), [{ field: start, dir: 'asc' }]);
eq('menu oplopend zet één niveau', applyColumnSort(two, code, 'asc'), [{ field: code, dir: 'asc' }]);
eq('menu aflopend zet één niveau', applyColumnSort(none, code, 'desc'), [{ field: code, dir: 'desc' }]);
eq('wissen haalt alleen dat niveau weg', applyColumnSort(two, start, 'clear'), [{ field: name, dir: 'desc' }]);
eq('wissen van een ongesorteerde kolom laat de sortering staan', applyColumnSort(two, code, 'clear'), two);

const duplicate: SortLevel[] = [{ field: name, dir: 'desc' }, { field: start, dir: 'asc' }, { field: name, dir: 'asc' }];
eq('wissen haalt elk niveau van die kolom weg', applyColumnSort(duplicate, name, 'clear'), [{ field: start, dir: 'asc' }]);
eq('shift-klik op een aflopende kolom haalt elk niveau ervan weg', applyColumnSort(duplicate, name, 'add'), [{ field: start, dir: 'asc' }]);

eq('stand van het tweede niveau', columnSortState(two, name), { dir: 'desc', level: 2 });
eq('een andere activiteitscode is niet gesorteerd', columnSortState([{ field: code, dir: 'asc' }], otherCode), null);

const task = (id: string, extra: Partial<Task>): Task => ({ id, name: id, ...extra }) as Task;
const ctx: ViewContext = {
  activityCodeTypes: [{
    id: 'fase', name: 'Fase',
    values: [{ id: 'acv_z', code: 'A' }, { id: 'acv_a', code: 'Z' }],
  }] as unknown as ViewContext['activityCodeTypes'],
  customFieldDefs: [], resources: [], assignments: [], noneLabel: '-',
  calendar: { id: 'vol', hoursPerDay: 8 } as WorkCalendar,
};
const ids = (tasks: Task[]) => tasks.map(t => t.id);
const wbs: FieldRef = { src: 'builtin', key: 'wbsCode' };
const wbsTasks = ['1.10', '1.2', '1.1', '1.11', '1.9', '1.2.1', '1.A2', '1.A10', '2'].map(code => task(code, { wbsCode: code }));
eq('WBS sorteert per genummerd deel', ids(sortTasks(wbsTasks, [{ field: wbs, dir: 'asc' }], ctx)),
  ['1.1', '1.2', '1.2.1', '1.9', '1.10', '1.11', '1.A2', '1.A10', '2']);
eq('WBS aflopend keert die volgorde om', ids(sortTasks(wbsTasks, [{ field: wbs, dir: 'desc' }], ctx)),
  ['2', '1.A10', '1.A2', '1.11', '1.10', '1.9', '1.2.1', '1.2', '1.1']);
const mixed = ['1.10', '1.1A', '1.2', '1.1', '1.01'];
const mixedOrders = [mixed, [...mixed].reverse(), ['1.2', '1.1A', '1.01', '1.10', '1.1']];
for (const [index, order] of mixedOrders.entries()) {
  eq(`gemengde WBS-codes sorteren gelijk, invoervolgorde ${index + 1}`,
    ids(sortTasks(order.map(code => task(code, { wbsCode: code })), [{ field: wbs, dir: 'asc' }], ctx)),
    ['1.01', '1.1', '1.1A', '1.2', '1.10']);
}
eq('lange cijferreeksen in een WBS-code vergelijken op volle precisie',
  ids(sortTasks(['1.9007199254740993A', '1.9007199254740992B'].map(code => task(code, { wbsCode: code })),
    [{ field: wbs, dir: 'asc' }], ctx)),
  ['1.9007199254740992B', '1.9007199254740993A']);

const codeTasks = [
  task('z', { activityCodes: { fase: 'acv_a' } }),
  task('leeg', {}),
  task('a', { activityCodes: { fase: 'acv_z' } }),
  task('onbekend', { activityCodes: { fase: 'acv_weg' } }),
];
eq('activiteitscode sorteert in de volgorde van de waarden, niet op id',
  ids(sortTasks(codeTasks, [{ field: code, dir: 'asc' }], ctx)), ['a', 'z', 'onbekend', 'leeg']);

const duration: FieldRef = { src: 'builtin', key: 'duration' };
const hours = (id: string, minutes: number, scheduleDuration: number, calendarId?: string) => task(id, {
  calendarId,
  time: { durationUnit: 'hours', durationMinutes: minutes, scheduleDuration } as Task['time'],
});
const days = (id: string, scheduleDuration: number, extra: Partial<Task['time']> = {}, calendarId?: string) => task(id, {
  calendarId,
  time: { durationUnit: 'days', durationType: 'WORKTIME', scheduleDuration, ...extra } as Task['time'],
});
const durationOrder = (tasks: Task[], dir: 'asc' | 'desc') => ids(sortTasks(tasks, [{ field: duration, dir }], ctx));
eq('duur zet een urentaak op haar uren, ook op een kalender met halve dagen',
  durationOrder([hours('twaalf uur', 720, 1.5), hours('acht uur op halve dagen', 480, 2, 'half')], 'asc'),
  ['acht uur op halve dagen', 'twaalf uur']);
eq('duur houdt dagen op volgorde van hun aantal, welke kalender de taak ook heeft',
  durationOrder([days('drie dagen op halve dagen', 3, {}, 'half'), days('twee dagen', 2)], 'asc'),
  ['twee dagen', 'drie dagen op halve dagen']);
eq('een verstreken dag telt als 24 uur, langer dan twee werkdagen',
  durationOrder([days('één verstreken dag', 1, { durationType: 'ELAPSEDTIME' }), days('twee werkdagen', 2)], 'asc'),
  ['twee werkdagen', 'één verstreken dag']);
eq('uren en dagen samen: dagen tellen met de dag van het projectkalender',
  durationOrder([days('twee dagen', 2), hours('twaalf uur', 720, 3, 'half'), hours('acht uur', 480, 1)], 'asc'),
  ['acht uur', 'twaalf uur', 'twee dagen']);
eq('duur aflopend keert die volgorde om',
  durationOrder([days('twee dagen', 2), hours('twaalf uur', 720, 3, 'half'), hours('acht uur', 480, 1)], 'desc'),
  ['twee dagen', 'twaalf uur', 'acht uur']);

const { store } = createAppStoreContext();
const shown = () => store.getState().viewRows.flatMap(row => (row.kind === 'task' ? [row.task.name] : []));
store.getState().addTask({ name: 'twee dagen', time: { durationUnit: 'days', scheduleDuration: 2 } as Task['time'] });
store.getState().addTask({ name: 'twaalf uur', time: { durationUnit: 'hours', durationMinutes: 720, scheduleDuration: 1.5 } as Task['time'] });
store.getState().setCalendar({ ...store.getState().calendar, workTime: undefined, hoursPerDay: 8 });
store.getState().setSort([{ field: duration, dir: 'asc' }]);
eq('de lijst sorteert op duur met de dag van het projectkalender', shown(), ['twaalf uur', 'twee dagen']);
store.getState().setCalendar({ ...store.getState().calendar, hoursPerDay: 4 });
eq('een kortere werkdag in het projectkalender sorteert de lijst meteen opnieuw, zonder herberekenen',
  shown(), ['twee dagen', 'twaalf uur']);

finish('column-sort');
