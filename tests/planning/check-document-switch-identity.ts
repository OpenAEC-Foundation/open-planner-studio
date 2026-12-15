import { useAppStore } from '@/state/appStore';
import { sameIFCSource } from '@/state/ifcSaveInput';
import { normalizeTaskDurationUnits } from '@/utils/taskDefaults';
import type { Task } from '@/types/task';
import { checkVoltooid } from './checkKit';

const S = () => useAppStore.getState();
const fails: string[] = [];
let checks = 0;
const ok = (label: string, cond: boolean) => { checks++; if (!cond) fails.push(label); };
const payloadOf = (id: string) => S().getOpenDocumentPayloads().find((d) => d.id === id)!.payload;

S().addTask({ name: 'A1' });
S().addTask({ name: 'A2' });
const a = S().activeDocumentId;
const b = S().newDocument();
S().addTask({ name: 'B1' });
S().switchDocument(a);
S().switchDocument(b);
const before = payloadOf(a);
S().switchDocument(a);
ok('01 A → B → A: de bron van A is referentieel dezelfde (geen herserialisatie)', sameIFCSource(before, payloadOf(a)));
ok('02 A → B → A: dezelfde takenarray', payloadOf(a).tasks === before.tasks);
S().switchDocument(b);
S().switchDocument(a);
ok('03 tweede rondje: nog steeds dezelfde bron', sameIFCSource(before, payloadOf(a)));

for (let n = 0; n < 300; n++) S().addTask({ name: `A${n + 3}` });
S().switchDocument(b);
const isFrozen = Object.isFrozen;
let probes = 0;
Object.isFrozen = (value: unknown) => { probes++; return isFrozen(value); };
try {
  S().switchDocument(a);
} finally {
  Object.isFrozen = isFrozen;
}
const shownRows = S().viewRows.length;
ok(`07 tabwissel: de store doorloopt de nieuwe rijen niet nog eens (${probes} vriescontroles bij ${shownRows} rijen)`,
  shownRows > 300 && probes < shownRows / 2);

const tasks = S().tasks.map((t) => ({ ...t, time: { ...t.time } }));
const legacy = { ...tasks[0], time: { ...tasks[0].time } } as Task;
delete (legacy.time as { durationUnit?: unknown }).durationUnit;
const mixed = [legacy, tasks[1]];
const out = normalizeTaskDurationUnits(mixed);
ok('04 legacy-taak: nieuwe array met genormaliseerde eenheid', out !== mixed && out[0].time.durationUnit === 'days');
ok('05 legacy-taak: de ongewijzigde taak blijft hetzelfde object', out[1] === mixed[1]);
ok('06 niets te doen: dezelfde array', normalizeTaskDurationUnits(tasks) === tasks);

if (fails.length) {
  for (const f of fails) console.log(`XX ${f}`);
  console.log(`check-document-switch-identity: ${fails.length}/${checks} ROOD`);
  process.exit(1);
}
console.log(`check-document-switch-identity: ${checks}/${checks} groen`);
checkVoltooid();
