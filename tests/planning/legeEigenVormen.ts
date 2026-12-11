import { PSET, PROP, PSET_OWNER_KIND } from '@/services/ifc/ifcPsets';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { sameWrittenPlanning, planningDifference } from '@/services/ifc/foreign/planningCanon';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import { fixture } from './ifcRoundtripFixture';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const EMPTY_FORMS = ['$', "IFCTEXT('')", "IFCLABEL('')", "IFCTEXT(' ')", "IFCTEXT('[]')", "IFCLABEL('[ ]')", "IFCTEXT('{}')", "IFCLABEL('{ }')"] as const;

export interface FormReading {
  readonly context: string;
  readonly pset: string;
  readonly prop: string;
  readonly form: string;
  readonly absent: boolean;
  readonly difference: string;
}

const OWNER_STEP = { project: 13, schedule: 47, calendar: 39, resource: 228, task: 52 } as const;
const end = (t: string, body: string) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, () => `${body}\nENDSEC;\nEND-ISO-10303-21;\n`);
const lineOf = (t: string, id: string) => new RegExp(`^#${id}=[^\\n]*$`, 'm').exec(t)?.[0];

function setsOn(t: string, name: string, owner?: number): { line: string; ids: string[] }[] {
  const out: { line: string; ids: string[] }[] = [];
  const rel = new RegExp(`^#\\d+=IFCRELDEFINESBYPROPERTIES\\([^\\n]*,\\((#\\d+)\\),#(\\d+)\\);$`, 'gm');
  for (const m of t.matchAll(rel)) {
    if (owner !== undefined && m[1] !== `#${owner}`) continue;
    const line = lineOf(t, m[2]);
    const set = line && new RegExp(`^#${m[2]}=IFCPROPERTYSET\\([^\\n]*,'${name}',[^,]*,\\(([^)]*)\\)\\);$`).exec(line);
    if (set) out.push({ line: set[0], ids: set[1].split(',') });
  }
  return out;
}

function variants(t: string, name: string, prop: string, sets: { line: string; ids: string[] }[], fresh: number, owner?: number): { without: string; with: (form: string) => string }[] {
  const out: { without: string; with: (form: string) => string }[] = [];
  for (const set of sets) {
    const at = set.ids.findIndex(id => new RegExp(`^${id}=IFCPROPERTYSINGLEVALUE\\('${prop}',`).test(lineOf(t, id.slice(1)) ?? ''));
    if (at >= 0) {
      const member = lineOf(t, set.ids[at].slice(1))!;
      const rest = set.ids.filter((_, k) => k !== at);
      const setId = /^#(\d+)=/.exec(set.line)![1];
      const without = rest.length > 0
        ? t.replace(set.line, () => set.line.replace(`(${set.ids.join(',')})`, () => `(${rest.join(',')})`)).replace(`${member}\n`, () => '')
        : t.split('\n').filter(l => l !== member && l !== set.line && !new RegExp(`^#\\d+=IFCRELDEFINESBYPROPERTIES\\([^\\n]*,#${setId}\\);$`).test(l)).join('\n');
      out.push({ without, with: form => t.replace(member, () => member.replace(/^(#\d+=IFCPROPERTYSINGLEVALUE\('[^']*',[^,]*,)[\s\S]*(,[^,]*\);)$/, (_m, a: string, z: string) => `${a}${form}${z}`)) });
    } else {
      out.push({ without: t, with: form => end(t, `#${fresh}=IFCPROPERTYSINGLEVALUE('${prop}',$,${form},$);`)
        .replace(set.line, () => set.line.replace(`(${set.ids.join(',')})`, () => `(${[...set.ids, `#${fresh}`].join(',')})`)) });
    }
  }
  if (sets.length === 0 && owner !== undefined) {
    out.push({ without: t, with: form => end(t, [`#${fresh}=IFCPROPERTYSINGLEVALUE('${prop}',$,${form},$);`,
      `#${fresh + 1}=IFCPROPERTYSET('${String(fresh + 1).padStart(22, '0')}',#6,'${name}',$,(#${fresh}));`,
      `#${fresh + 2}=IFCRELDEFINESBYPROPERTIES('${String(fresh + 2).padStart(22, '0')}',#6,$,$,(#${owner}),#${fresh + 1});`].join('\n')) });
  }
  return out;
}

export function formContexts(root: string): [string, string, boolean][] {
  const file = (path: string) => readFileSync(join(root, path), 'latin1');
  return [
    ['model', file('tests/fixtures/ifc-foreign/council/r8sol-zonder-lege-notitie-pset.ifc'), true],
    ['eigen', writeIFC(fixture as WriteIFCInput), false],
    ['xer-archief', file('tests/planning/fixtures/xer-archief-herschreven.ifc'), false],
    ['herstelkenmerk', file('tests/planning/fixtures/backup-met-kenmerk.ifc'), false],
  ];
}

export async function readerAbsentForms(contexts: readonly [string, string, boolean][], read: (text: string) => Promise<WriteIFCInput>,
  forms: readonly string[] = EMPTY_FORMS): Promise<FormReading[]> {
  const readings: FormReading[] = [];
  const cache = new Map<string, WriteIFCInput>();
  const opened = async (text: string) => {
    let input = cache.get(text);
    if (!input) { input = await read(text); if (contexts.some(([, t]) => t === text)) cache.set(text, input); }
    return input;
  };
  for (const [context, text, alone] of contexts) {
    const fresh = Math.max(...[...text.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1]))) + 1;
    for (const key of Object.keys(PSET) as (keyof typeof PSET)[]) {
      const owner = alone ? OWNER_STEP[PSET_OWNER_KIND[key]] : undefined;
      const sets = setsOn(text, PSET[key], owner).slice(0, 3);
      for (const prop of Object.values(PROP[key]) as string[]) {
        for (const variant of variants(text, PSET[key], prop, sets, fresh, owner)) {
          let without: WriteIFCInput;
          try { without = await opened(variant.without); }
          catch (error) { readings.push({ context, pset: PSET[key], prop, form: '-', absent: false, difference: `fout zonder: ${(error as Error).message}` }); continue; }
          for (const form of forms) {
            let withForm: WriteIFCInput;
            try { withForm = await opened(variant.with(form)); }
            catch (error) { readings.push({ context, pset: PSET[key], prop, form, absent: false, difference: `fout: ${(error as Error).message}` }); continue; }
            const absent = sameWrittenPlanning(without, withForm);
            readings.push({ context, pset: PSET[key], prop, form, absent, difference: absent ? '' : planningDifference(without, withForm).slice(0, 160) });
          }
        }
      }
    }
  }
  return readings;
}
