import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareDefinition } from '@/services/ifc/ifcx/releaseDefinitions';
import { hasOwn } from '@/utils/guards';

const usage = 'npm run ifcx:releases -- <release>=<openaec.ifcx of that release> ... (oldest first)';
const target = join(process.cwd(), 'src/services/ifc/ifcx/releaseDefinitions.json');
const USED_BY_OPS = [
  'openaec::links', 'openaec::planning::activity', 'openaec::planning::assignment', 'openaec::planning::baseline',
  'openaec::planning::calendar', 'openaec::planning::resource', 'openaec::planning::schedule', 'openaec::planning::sequence',
  'openaec::planning::workplan', 'openaec::project::metadata', 'openaec::source::embeddedFile', 'openaec::work',
  'openaec::work::reference',
];
type Schemas = Record<string, Record<string, unknown>>;

const releases = process.argv.slice(2).map(argument => {
  const [release, path] = argument.split('=');
  if (!/^\d+\.\d+\.\d+$/.test(release ?? '') || !path) throw new Error(usage);
  return { release, schemas: (JSON.parse(readFileSync(path, 'utf8')) as { schemas: Schemas }).schemas };
});
if (!releases.length) throw new Error(usage);

const stayValid = (older: Schemas, newer: Schemas, name: string) => hasOwn(newer, name)
  && ['gelijk', 'aangevuld'].includes(compareDefinition(older[name], newer[name]).difference);

writeFileSync(target, `${JSON.stringify(Object.fromEntries(releases.map(({ release, schemas }, index) => [release, {
  definitions: Object.fromEntries(USED_BY_OPS.filter(name => hasOwn(schemas, name)).map(name => [name, schemas[name]])),
  changedIn: Object.fromEntries(releases.slice(index + 1).map(later => [later.release,
    Object.keys(schemas).filter(name => !stayValid(schemas, later.schemas, name)).sort()])),
}])), null, 1)}\n`);
