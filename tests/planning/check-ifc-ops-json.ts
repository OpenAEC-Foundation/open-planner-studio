import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { OPS_JSON_PROPS } from '@/services/ifc/ifcPsets';
import { checkVoltooid } from './checkKit';

let checks = 0;
const fails: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};

const ifcFiles = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return ifcFiles(path);
  return name.endsWith('.ifc') ? [path] : [];
});
const ALL_FILES = ['public/examples', 'examples', 'tests/fixtures', 'tests/planning/fixtures'].flatMap(ifcFiles);
const USER_TEXT_PSETS = new Set(['OPS_CustomFields', 'OPS_ActivityCodes']);
const PSET_LINE = /^#(\d+)=IFCPROPERTYSET\('[^']*',[^,]*,'(OPS_\w+)',[^,]*,\(([^)]*)\)\);/gm;
const JSON_PROP_LINE = /^#(\d+)=IFCPROPERTYSINGLEVALUE\('(\w+)',\$,IFCTEXT\('[[{]/gm;

const unregistered = new Set<string>();
for (const file of ALL_FILES) {
  const text = readFileSync(file, 'utf8');
  const jsonProps = new Map<string, string>();
  for (const m of text.matchAll(JSON_PROP_LINE)) jsonProps.set(m[1], m[2]);
  for (const m of text.matchAll(PSET_LINE)) {
    if (USER_TEXT_PSETS.has(m[2])) continue;
    for (const ref of m[3].split(',').map(r => r.trim().replace('#', ''))) {
      const prop = jsonProps.get(ref);
      if (prop !== undefined && !OPS_JSON_PROPS.get(m[2])?.has(prop)) unregistered.add(`${m[2]}.${prop}`);
    }
  }
}
eq(`register: elke JSON-waarde in een OPS-pset van ${ALL_FILES.length} bestanden staat in OPS_JSON_PROPS`, [...unregistered].sort(), []);

for (const file of ifcFiles('public/examples')) {
  eq(`${file}: een voorbeeld meldt geen onleesbare JSON`, readIFC(readFileSync(file, 'utf8')).ifcUnreadableJson, undefined);
}

const base = readFileSync('public/examples/showcase-verbouwing-eengezinswoning.ifc', 'utf8');
const project = /^#(\d+)=IFCPROJECT\('[^']*',#\d+,'([^']*)'/m.exec(base)!;
const end = base.lastIndexOf('ENDSEC;');
const projectId = readIFC(base).project.id;
let n = 0;
for (const [pset, props] of OPS_JSON_PROPS) {
  for (const prop of props) {
    n++;
    const id = 990000 + n * 3;
    const guid = (k: number) => `0opsjson${String(n).padStart(3, '0')}${k}`.padEnd(22, '0');
    const extra = `#${id}=IFCPROPERTYSINGLEVALUE('${prop}',$,IFCTEXT('{"kapot":"a\\\\b'),$);\n`
      + `#${id + 1}=IFCPROPERTYSET('${guid(1)}',#6,'${pset}',$,(#${id}));\n`
      + `#${id + 2}=IFCRELDEFINESBYPROPERTIES('${guid(2)}',#6,$,$,(#${project[1]}),#${id + 1});\n`;
    const text = base.slice(0, end) + extra + base.slice(end);
    let read: ReturnType<typeof readIFC> | undefined;
    try { read = readIFC(text); } catch (error) { eq(`${pset}.${prop}: lezen`, `gooit: ${String(error)}`, 'leest'); continue; }
    const args = [`'${prop}'`, '$', `IFCTEXT('{"kapot":"a\\\\b')`, '$'];
    eq(`${pset}.${prop}: een onleesbare waarde noemt het object, zijn id en de property`, read.ifcUnreadableJson,
      [{ label: `${project[2]} (${prop})`, ids: [projectId], values: [{ owners: [`proj:${projectId}`], pset, name: prop, args, followedBy: [] }] }]);
    const record = `IFCPROPERTYSINGLEVALUE(${args.join(',')});`;
    const saved = writeIFC(read);
    eq(`${pset}.${prop}: opslaan neemt de onleesbare waarde byte-gelijk mee`, saved.split('\n').filter(line => line.endsWith(`=${record}`)).length, 1);
    eq(`${pset}.${prop}: heropenen meldt dezelfde waarde aan hetzelfde object`, readIFC(saved).ifcUnreadableJson, read.ifcUnreadableJson);
  }
}

{
  const [pset, props] = [...OPS_JSON_PROPS][0];
  const prop = [...props][0];
  const extra = `#990001=IFCPROPERTYSINGLEVALUE('${prop}',$,IFCTEXT('{"kapot":"ab'),$);\n`
    + `#990004=IFCPROPERTYSINGLEVALUE('Opmerking',$,IFCTEXT('caf\\X\\E9'),$);\n`
    + `#990002=IFCPROPERTYSET('0opsjsonzonder1000000',#6,'${pset}',$,(#990001,#990004));\n`
    + `#990003=IFCRELDEFINESBYPROPERTIES('0opsjsonzonder2000000',#6,$,$,(#${project[1]}),#990002);\n`;
  const text = base.slice(0, end) + extra + base.slice(end);
  eq(`${pset}.${prop}: kapotte JSON zonder backslash leest in beide lezingen gelijk en is geen tekstcoderingsmelding`,
    readIFC(text).ifcUnreadableJson, undefined);
}

if (fails.length > 0) {
  console.log(`XX  ifc-ops-json: ${fails.length} van ${checks} checks rood`);
  for (const f of fails.slice(0, 40)) console.log(`   - ${f}`);
  process.exit(1);
}
console.log(`OK  ifc-ops-json: alle checks groen (${checks}; ${n} JSON-properties in het register, ${ALL_FILES.length} bestanden)`);
checkVoltooid();
