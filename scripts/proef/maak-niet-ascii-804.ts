import { readFileSync, writeFileSync } from 'node:fs';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';

const [from, to] = process.argv.slice(2);
const read = readIFC(readFileSync(from, 'utf8'));
const fields: CustomFieldDef[] = ['Kostenplaats é', 'Bouwdeel ü', 'Gebied 中', 'Opmerking ë', 'Straße ß'].map((name, k) => ({ id: `cfd-na-${k}`, name, type: 'text' }));
const codes: ActivityCodeType[] = [
  { id: 'act-na-0', name: 'Fase ü', values: ['Ruwbouw é', 'Afbouw ë', 'Oplevering 中'].map((code, k) => ({ id: `act-na-0-v${k}`, code, description: `Omschrijving ${code}`, color: '#aabbcc' })) },
  { id: 'act-na-1', name: 'Zone 中', values: ['Noord ö', 'Zuid ü'].map((code, k) => ({ id: `act-na-1-v${k}`, code, description: '', color: '#112233' })) },
];
const tasks = read.tasks.map((task, i) => ({
  ...task,
  customFields: { [fields[i % fields.length].id]: `Waarde é ${i}` },
  activityCodes: { 'act-na-0': codes[0].values[i % 3].id, 'act-na-1': codes[1].values[i % 2].id },
}));
const text = writeIFC({ ...read, tasks, customFieldDefs: fields, activityCodeTypes: codes });
const back = readIFC(text);
if (back.tasks.length !== read.tasks.length || JSON.stringify(back.customFieldDefs.map(d => d.name)) !== JSON.stringify(fields.map(d => d.name))
  || JSON.stringify(back.activityCodeTypes.map(t => t.name)) !== JSON.stringify(codes.map(t => t.name))) throw new Error('niet-ASCII-fixture leest niet terug');
writeFileSync(to, text);
console.log(`NIETASCII ${JSON.stringify({ tasks: back.tasks.length, bytes: Buffer.byteLength(text), fields: back.customFieldDefs.length, codes: back.activityCodeTypes.length })}`);
