import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOCALES, NAMESPACES, formatLocale, keyExists, removeTranslation, serialize, setTranslation, translationKind,
  validateTranslations,
  type JsonObject, type Namespace, type Translation,
} from './i18n-tools';
import { orderSources, updateSourceHashForAdd, type UiSources } from './translate/ui';

function fail(message: string): never {
  console.log(`XX  i18n:add: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const update = args.includes('--update');
const afterIdx = args.indexOf('--after');
const after = afterIdx >= 0 ? args[afterIdx + 1] : undefined;
if (afterIdx >= 0 && !after) fail('--after verwacht de naam van een broersleutel');
const positional = args.filter((a, i) => !a.startsWith('--') && (afterIdx < 0 || i !== afterIdx + 1));
const [target, file] = positional;
if (!target || !file) {
  fail('gebruik: npm run i18n:add -- <ns>:<pad.naar.sleutel> <vertalingen.json> [--update] [--after <broer>]');
}

const sep = target.indexOf(':');
const ns = target.slice(0, sep) as Namespace;
const path = target.slice(sep + 1);
if (sep < 0 || !(NAMESPACES as readonly string[]).includes(ns) || !/^[\w-]+(\.[\w-]+)*$/.test(path)) {
  fail(`"${target}" is geen <ns>:<pad>; namespaces: ${NAMESPACES.join(', ')}`);
}

let input: Record<string, Translation>;
try {
  input = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Translation>;
} catch (err) {
  fail(`kan ${file} niet lezen als JSON: ${err instanceof Error ? err.message : String(err)}`);
}
const errors = validateTranslations(input);
if (errors.length > 0) fail(`niets geschreven, want:\n    - ${errors.join('\n    - ')}`);

const dir = join(process.cwd(), 'src/i18n/locales');
const read = (loc: string, n: string = ns) => JSON.parse(readFileSync(join(dir, loc, `${n}.json`), 'utf8')) as JsonObject;

const nl = read('nl');
const exists = keyExists(nl, path);
if (exists && !update) fail(`${ns}:${path} bestaat al — gebruik --update om hem te wijzigen`);
if (!exists && update) fail(`${ns}:${path} bestaat nog niet — laat --update weg om hem toe te voegen`);

setTranslation(nl, path, input.nl, exists ? undefined : after);
const nlText = serialize(nl);
const nlOrdered = formatLocale(nlText, nlText, 'nl');
writeFileSync(join(dir, 'nl', `${ns}.json`), nlOrdered);
const sourcesDir = join(process.cwd(), 'i18n/ui-sources');
const nlByNs = Object.fromEntries(NAMESPACES.map(n => [n, n === ns ? JSON.parse(nlOrdered) as JsonObject : read('nl', n)]));
const written: string[] = ['nl'];
const left: string[] = [];
for (const loc of LOCALES) {
  if (loc === 'nl') continue;
  const data = read(loc);
  const sourcesFile = join(sourcesDir, `${loc}.json`);
  const sources = existsSync(sourcesFile) ? JSON.parse(readFileSync(sourcesFile, 'utf8')) as UiSources : {};
  let sourcesChanged: boolean;
  if (input[loc] !== undefined) {
    setTranslation(data, path, input[loc]);
    writeFileSync(join(dir, loc, `${ns}.json`), formatLocale(serialize(data), nlOrdered, loc));
    written.push(loc);
    sourcesChanged = updateSourceHashForAdd(sources, loc, ns, path, input.nl);
  } else {
    const kind = translationKind(data, path);
    if (kind !== undefined && kind !== (typeof input.nl !== 'string') && removeTranslation(data, path)) {
      writeFileSync(join(dir, loc, `${ns}.json`), formatLocale(serialize(data), nlOrdered, loc));
    }
    left.push(loc);
    const h = sources[ns];
    sourcesChanged = h !== undefined && h[path] !== undefined;
    if (sourcesChanged) delete h![path];
  }
  if (!sourcesChanged) continue;
  mkdirSync(sourcesDir, { recursive: true });
  writeFileSync(sourcesFile, serialize(orderSources(sources, nlByNs) as unknown as JsonObject));
}
console.log(`OK  i18n:add: ${ns}:${path} ${exists ? 'gewijzigd' : 'toegevoegd'} in ${written.length} locale(s) (${written.join(', ')})`);
if (left.length) {
  console.log(`..  ${left.length} locale(s) niet opgegeven (valt terug op en): ${left.join(', ')}`);
  console.log('..  de vertaalstraat vult ze aan (`npm run translate -- prepare ui <taal> --missing` en `--stale`); een release eist `npm run verify:translations`');
}
