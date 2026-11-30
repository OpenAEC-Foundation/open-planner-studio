import { createCheckKit } from './checkKit';
import { applyColumnSort, columnSortState, sortFieldsByColumn } from '@/engine/view/columnSort';
import type { FieldRef, SortLevel } from '@/types/view';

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

eq('stand van het tweede niveau', columnSortState(two, name), { dir: 'desc', level: 2 });
eq('een andere activiteitscode is niet gesorteerd', columnSortState([{ field: code, dir: 'asc' }], otherCode), null);

finish('column-sort');
