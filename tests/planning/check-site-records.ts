import './domStub';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { saveRecords, tasksToRecords, type SiteRecord } from '@/services/fileAccess/siteHostRecords';
import { ifcObjectSeed, writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { readIFCWithXerReconstruction } from '@/services/ifc/ifcReadWithXer';
import { readXER } from '@/services/xer/xerReader';
import { writeXER } from '@/services/xer/xerWriter';
import { freshPayload, payloadFromImport } from '@/state/documentContract';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { Task } from '@/types/task';
import { checkVoltooid } from './checkKit';

const failures: string[] = [];
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${label}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
}

type Opened = ReturnType<typeof payloadFromImport>;
const keysOf = (opened: Opened) => tasksToRecords(opened.tasks, opened, (id) => opened.ifcGlobalIds![ifcObjectSeed('task', id)]!)
  .map(record => record.key);

function asXer(example: string): Uint8Array {
  const text = readFileSync(join(process.cwd(), 'public/examples', example), 'utf8');
  const source = payloadFromImport(readIFC(text), null);
  return writeXER({ ...source, resourceCalendars: source.calendars } as unknown as Parameters<typeof writeXER>[0]).bytes;
}
function openXer(bytes: Uint8Array): Opened {
  const read = readXER(bytes);
  const parsed = 'documents' in read ? read.documents[0]! : read;
  return payloadFromImport(parsed as Parameters<typeof payloadFromImport>[0], null);
}

const villaXer = asXer('10-villa-wassenaar.ifc');
const villa = openXer(villaXer);
const office = openXer(asXer('03-kantoorgebouw-zuidas.ifc'));
const villaKeys = keysOf(villa);
eq('de twee planningen delen P6-nummers', villa.tasks.some(a => office.tasks.some(b => a.id === b.id)), true);
eq('twee P6-planningen delen geen sleutel', villaKeys.filter(key => keysOf(office).includes(key)), []);
eq('opnieuw openen houdt de sleutels', keysOf(openXer(villaXer)), villaKeys);
const saved = payloadFromImport(await readIFCWithXerReconstruction(writeIFC(buildWriteIFCInput(villa, 'planOnly'))), null);
eq('opslaan als IFC houdt de sleutels', keysOf(saved), villaKeys);

const plan = freshPayload();
function record(time: Partial<Task['time']>, over: Partial<Task> = {}): SiteRecord {
  const task = {
    id: 'a', name: 'a', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED', isMilestone: false,
    priority: 500, parentId: null, childIds: [], resourceIds: [], ...over,
    time: { ...createDefaultTaskTime('2026-11-02', 1), ...time },
  } as Task;
  return tasksToRecords([task], plan, id => id)[0]!;
}
const elapsed = record({ durationType: 'ELAPSEDTIME', earlyStart: '2026-11-02T00:00', earlyFinish: '2026-11-05T00:00', completion: 0.996 });
eq('einde om middernacht hoort bij de dag ervoor', [elapsed.task.start, elapsed.task.end], ['2026-11-02', '2026-11-04']);
eq('bijna klaar is niet klaar', elapsed.task.progress, 99);
eq('klaar is klaar', record({ completion: 1 }).task.progress, 100);

const sizes: number[] = [];
const host = { projects: async () => [], list: async () => [], save: async (records: SiteRecord[]) => { sizes.push(records.length); return records; } };
eq('alle taken bewaard', await saveRecords(host, Array.from({ length: 1201 }, () => elapsed), 'P'), 1201);
eq('hoogstens 500 per verzoek', sizes, [500, 500, 201]);

for (const line of failures) console.log(`XX ${line}`);
if (failures.length > 0) process.exitCode = 1;
else console.log(`OK ${villaKeys.length} taken`);
checkVoltooid();
