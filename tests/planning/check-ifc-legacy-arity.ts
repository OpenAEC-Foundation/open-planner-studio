import './domStub';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { normalizeTaskDates } from '@/state/migrations/minuteModel';
import type { ImportResult } from '@/services/importTypes';
import { checkVoltooid } from './checkKit';
import { MergeNeedsPhase2Error, prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { openInStore } from './ifcAppRoute';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OLD = readFileSync(join(HERE, 'fixtures', 'ifc-arity-oude-writer.ifc'), 'utf8');

let checks = 0;
const diffs: string[] = [];
function ok(label: string, cond: boolean): void {
  checks++;
  if (!cond) diffs.push(label);
}
function eq(label: string, got: unknown, want: unknown): void {
  ok(`${label} (kreeg ${JSON.stringify(got)}, verwacht ${JSON.stringify(want)})`, isDeepStrictEqual(got, want));
}
function firstDiffs(a: unknown, b: unknown, path = '', out: string[] = []): string[] {
  if (out.length >= 5 || isDeepStrictEqual(a, b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      firstDiffs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out);
    }
  } else {
    out.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} ≠ ${JSON.stringify(b)?.slice(0, 80)}`);
  }
  return out;
}
const comparable = (r: ImportResult): ImportResult => ({ ...r, assignments: r.assignments.map(a => ({ ...a, id: '' })) });
function same(label: string, got: ImportResult, want: ImportResult): void {
  const [g, w] = [comparable(got), comparable(want)];
  ok(`${label}: ${firstDiffs(g, w).join('; ')}`, isDeepStrictEqual(g, w));
}

const RESOURCE_TYPES = ['IFCLABORRESOURCE', 'IFCCONSTRUCTIONEQUIPMENTRESOURCE', 'IFCCONSTRUCTIONMATERIALRESOURCE',
  'IFCSUBCONTRACTRESOURCE', 'IFCCREWRESOURCE'];

function splitArgs(inner: string): string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, cur = '';
  for (const ch of inner) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (!quoted && depth === 0 && ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
type Line = { id: string; type: string; args: string[] };
function lines(ifc: string): Line[] {
  const out: Line[] = [];
  for (const l of ifc.split('\n')) {
    const m = /^#(\d+)=([A-Z0-9]+)\((.*)\);$/.exec(l);
    if (m) out.push({ id: m[1], type: m[2], args: splitArgs(m[3]) });
  }
  return out;
}
function arities(ifc: string, types: string[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const t of types) out[t] = [...new Set(lines(ifc).filter(l => l.type === t).map(l => l.args.length))].sort();
  return out;
}
function rewrite(ifc: string, pick: (type: string) => boolean, fn: (args: string[]) => string[]): string {
  return ifc.split('\n').map((l) => {
    const m = /^(#\d+)=([A-Z0-9]+)\((.*)\);$/.exec(l);
    if (!m || !pick(m[2])) return l;
    return `${m[1]}=${m[2]}(${fn(splitArgs(m[3])).join(',')});`;
  }).join('\n');
}
const withoutProjectDates = (ifc: string) => ifc.replace("'ProjectStartDate'", "'Onbekend1'").replace("'ProjectEndDate'", "'Onbekend2'");

const CONTROL = ['IFCWORKPLAN', 'IFCWORKSCHEDULE', 'IFCWORKCALENDAR', ...RESOURCE_TYPES];
const OLD_ARITY = { IFCWORKPLAN: [15], IFCWORKSCHEDULE: [15], IFCWORKCALENDAR: [8], ...Object.fromEntries(RESOURCE_TYPES.map(t => [t, [9]])) };
const NEW_ARITY = { IFCWORKPLAN: [14], IFCWORKSCHEDULE: [14], IFCWORKCALENDAR: [9], ...Object.fromEntries(RESOURCE_TYPES.map(t => [t, [11]])) };
eq('1 fixture heeft de oude ariteit', arities(OLD, CONTROL), OLD_ARITY);

const rOld = readIFC(OLD);
{
  const lib = (name: 'Tweeploegen' | 'Nachtploeg' | 'Eigen rooster') => (rOld.resourceCalendars ?? []).find(c => c.name === name);
  ok('1a projectkalender: feestdagen gelezen', rOld.calendar.holidays.length > 10);
  eq('1b projectkalender: werkende uitzondering met banden', rOld.calendar.workingExceptions,
    [{ name: 'Inhaalzaterdag', startDate: '2027-06-12', endDate: '2027-06-12', bands: [{ start: 420, end: 720 }] }]);
  eq('1c bibliotheek: ploeg per kalender', [lib('Tweeploegen')?.shift, lib('Nachtploeg')?.shift, lib('Eigen rooster')?.shift],
    ['SECOND', 'THIRD', 'USERDEFINED']);
  ok('1d bibliotheek: tweeploegenkalender is een uurkalender met twee banden',
    lib('Tweeploegen')?.workTime?.byWeekday[1]?.length === 2);
  eq('1e bibliotheek: werkende uitzondering op de tweeploegenkalender', lib('Tweeploegen')?.workingExceptions?.map(e => e.name), ['Zaterdagdienst']);
  eq('1f baselines', (rOld.baselines ?? []).map(b => b.name), ['Baseline plan', 'Herplanning']);
  eq('1g vijf resourcesoorten', [...new Set(rOld.resources.map(r => r.type))].sort(), ['CREW', 'EQUIPMENT', 'LABOR', 'MATERIAL', 'SUBCONTRACTOR']);
  eq('1h contractuele projectinvoer uit het pset, inclusief leeg einde',
    [rOld.project.startDate, rOld.project.endDate], ['2027-05-06', '']);
}

const NEW = writeIFC(rOld);
eq('2a de huidige writer schrijft de schema-ariteit', arities(NEW, CONTROL), NEW_ARITY);
const moments = (r: ImportResult): ImportResult => ({ ...r,
  tasks: r.tasks.map(t => JSON.parse(JSON.stringify(normalizeTaskDates(t, { calendar: r.calendar, calendars: r.resourceCalendars ?? [] })))) });
const rNew = readIFC(writeIFC(moments(rOld)));
eq('2b het oude bestand heeft geen LiteralTimes-markering', rOld.ifcLiteralCalendarIds, undefined);
same('2b oud bestand en nieuw equivalent lezen dezelfde momenten op TimeModel na', moments(rNew), moments({ ...rOld, timeModel: 'MINUTES-1', ifcLiteralCalendarIds: rNew.ifcLiteralCalendarIds }));
const earthworksRest = (r: ImportResult) => r.tasks.find(t => t.name === 'Earthworks for extension')?.time.remainingTime;
eq('2c oud bestand: de opgeslagen rest blijft staan (2 d, niet de exacte 1,8 d)', [earthworksRest(rOld), earthworksRest(rNew)], [2, 2]);
const rFrac: ImportResult = { ...rOld, tasks: rOld.tasks.map(t => t.name === 'Earthworks for extension'
  ? { ...t, time: { ...t.time, remainingTime: 1.8 } } : t) };
const rNewFrac = readIFC(writeIFC(moments(rFrac)));
same('2b gebroken rest: dezelfde momenten op TimeModel na', moments(rNewFrac), moments({ ...rFrac, timeModel: 'MINUTES-1', ifcLiteralCalendarIds: rNewFrac.ifcLiteralCalendarIds }));
eq('2c gebroken rest (B3) blijft bewaard', earthworksRest(rNewFrac), 1.8);
eq('2d een planningseinde zonder tijd komt terug als het einde van die werkdag',
  [rFrac.tasks[1].time.scheduleFinish, rNewFrac.tasks[1].time.scheduleFinish], ['2027-05-12', '2027-05-12T16:00']);
const rRaw = readIFC(writeIFC(rFrac));
same('2e ruwe route: dezelfde momenten als het oude bestand, op TimeModel na', moments(rRaw), moments({ ...rFrac, timeModel: 'MINUTES-1', ifcLiteralCalendarIds: rRaw.ifcLiteralCalendarIds }));
const prep = (r: ImportResult) => r.tasks.find(t => t.name === '1. Preparation')?.time;
eq('2e ruwe route: "1. Preparation" eindigt op 12 mei 16:00, vroeg einde 19 mei 16:00',
  [prep(rRaw)?.scheduleFinish, prep(rRaw)?.earlyFinish, prep(rRaw)?.lateFinish], ['2027-05-12T16:00', '2027-05-19T16:00', '2027-05-19T16:00']);
eq('2e ruwe route: een kale werkelijke start blijft het 07:00-anker',
  rRaw.tasks.find(t => t.name === 'Set up site')?.time.actualStart?.slice(11), '07:00');

const converted = rewrite(
  rewrite(
    rewrite(OLD, t => t === 'IFCWORKPLAN' || t === 'IFCWORKSCHEDULE', a => [...a.slice(0, 11), ...a.slice(12)]),
    t => t === 'IFCWORKCALENDAR', a => [...a.slice(0, 5), '$', ...a.slice(5)]),
  t => RESOURCE_TYPES.includes(t), a => [...a.slice(0, 8), '$', '$', ...a.slice(8)]);
eq('3a omzetting levert de schema-ariteit', arities(converted, CONTROL), NEW_ARITY);
same('3b zelfde inhoud in oude en nieuwe ariteit leest identiek', readIFC(converted), rOld);

{
  const oldPlan = lines(OLD).find(l => l.type === 'IFCWORKPLAN')!.args;
  const samePlan = rewrite(NEW, type => type === 'IFCWORKPLAN', a =>
    [...a.slice(0, 11), oldPlan[12], oldPlan[13], ...a.slice(13)]);
  eq('4a fixture: nieuwe ariteit blijft behouden', arities(samePlan, ['IFCWORKPLAN']), { IFCWORKPLAN: [14] });
  const fromOld = readIFC(withoutProjectDates(OLD)).project;
  const fromNew = readIFC(withoutProjectDates(samePlan)).project;
  const fromConverted = readIFC(withoutProjectDates(converted)).project;
  ok('4a controle: de pset-namen zijn echt weg', !withoutProjectDates(OLD).includes("'ProjectStartDate'"));
  eq('4b oud: start/einde uit het WORKPLAN-slot', [fromOld.startDate, fromOld.endDate], ['2027-05-06', '2027-05-13']);
  eq('4c nieuw: zelfde start/einde', [fromNew.startDate, fromNew.endDate], [fromOld.startDate, fromOld.endDate]);
  eq('4d omgezet: zelfde start/einde', [fromConverted.startDate, fromConverted.endDate], [fromOld.startDate, fromOld.endDate]);
  const nativeProject = readIFC(NEW).project;
  eq('4e nieuw met pset: contractuele projectinvoer blijft staan',
    [nativeProject.startDate, nativeProject.endDate], ['2027-05-06', '']);
  const shownPlan = readIFC(withoutProjectDates(NEW)).project;
  eq('4f nieuw zonder pset: getoonde planomvang uit het werkplan',
    [shownPlan.startDate, shownPlan.endDate], ['2027-05-06', '2027-07-07']);
}

for (const [label, ifc] of [['oud', OLD], ['nieuw', NEW]] as const) {
  const all = ifc.split('\n');
  const isBaseline = (l: string) => l.includes('=IFCWORKSCHEDULE(') && l.includes('.BASELINE.');
  const isPlanned = (l: string) => l.includes('=IFCWORKSCHEDULE(') && l.includes('.PLANNED.');
  const planned = all.find(isPlanned)!;
  const plannedGuid = /\('([^']+)'/.exec(planned)![1];
  const rest = all.filter(l => !isBaseline(l));
  const at = rest.indexOf(planned);
  const reordered = [...rest.slice(0, at), ...all.filter(isBaseline), ...rest.slice(at)].join('\n');
  ok(`5a ${label}: controle, de baseline staat nu vóór het gewone werkschema`,
    reordered.indexOf('.BASELINE.') >= 0 && reordered.indexOf('.BASELINE.') < reordered.indexOf(planned));
  const r = readIFC(reordered);
  eq(`5b ${label}: het werkschema-GlobalId is dat van het gewone schema`, r.ifcGlobalIds?.[`ws:${r.project.id}`], plannedGuid);
}

{
  const ext = [
    'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('x.ifc','',(''),(''),'','','');",
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    "#1=IFCPROJECT('0proj000000000000000001',$,'Extern',$,$,$,$,$,$);",
    "#2=IFCWORKPLAN('0plan000000000000000001',$,'Plan',$,$,$,'2026-01-01T00:00:00',$,$,$,$,'2026-03-02T08:00:00','2026-04-30T17:00:00',.PLANNED.);",
    'ENDSEC;', 'END-ISO-10303-21;', '',
  ].join('\n');
  const p = readIFC(ext).project;
  eq('6a 14-argument-IfcWorkPlan: StartTime en FinishTime op hun schemaplek', [p.startDate, p.endDate], ['2026-03-02', '2026-04-30']);
  eq('6b het schema uit de kop', p.ifcSchema, 'IFC4');
}

{
  const head = [
    'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('x.ifc','',(''),(''),'','','');",
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    "#1=IFCPROJECT('0proj000000000000000001',$,'Extern',$,$,$,$,$,$);",
  ];
  const tail = ['ENDSEC;', 'END-ISO-10303-21;', ''];
  const schedule = (id: number, guid: string, type: string, arity: 14 | 15) =>
    `#${id}=IFCWORKSCHEDULE('${guid}',$,'${type}',$,$,$,'2026-01-01T00:00:00',$,$,$,$,${arity === 15 ? '$,' : ''}'2026-03-02T08:00:00','2026-04-30T17:00:00',.${type}.);`;
  const task = (id: number, name: string) =>
    `#${id}=IFCTASK('0tsk00000000000000000${id}',$,'${name}',$,$,'${name}',$,$,$,.F.,$,$,.CONSTRUCTION.);`;
  const names = (ifc: string) => readIFC(ifc).tasks.map(t => t.name);

  for (const arity of [14, 15] as const) {
    const only = [...head, schedule(2, '0sch0000000000000000001', 'BASELINE', arity), task(10, 'A'), task(11, 'B'),
      "#20=IFCRELASSIGNSTOCONTROL('0rel0000000000000000001',$,$,$,(#10,#11),$,#2);", ...tail].join('\n');
    eq(`7a alleen een .BASELINE.-werkschema (${arity} argumenten): de taken blijven`, names(only), ['A', 'B']);
  }

  const bonsai = [...head,
    schedule(2, '0sch0000000000000000001', 'PLANNED', 14), schedule(3, '0sch0000000000000000002', 'BASELINE', 14),
    task(10, 'R'), task(11, 'T1'), task(12, 'T2'), task(20, 'R-bl'), task(21, 'T1-bl'), task(22, 'T2-bl'), task(23, 'T3-bl'),
    "#30=IFCRELASSIGNSTOCONTROL('0rel0000000000000000001',$,$,$,(#10),$,#2);",
    "#31=IFCRELASSIGNSTOCONTROL('0rel0000000000000000002',$,$,$,(#20),$,#3);",
    "#32=IFCRELNESTS('0rel0000000000000000003',$,$,$,#10,(#11,#12));",
    "#33=IFCRELNESTS('0rel0000000000000000004',$,$,$,#20,(#21,#22));",
    "#34=IFCRELNESTS('0rel0000000000000000005',$,$,$,#22,(#23));",
    ...tail].join('\n');
  eq('7b Bonsai-vorm: alleen de boom van het gewone werkschema, zonder losse baselinekinderen',
    names(bonsai), ['R', 'T1', 'T2']);
  for (const arity of [14, 15] as const) {
    eq(`7c dezelfde vorm met ${arity} argumenten per werkschema`,
      names(bonsai.replace(/#(2|3)=IFCWORKSCHEDULE\([^\n]*/g, (line) => {
        const id = Number(/^#(\d+)/.exec(line)![1]);
        return schedule(id, id === 2 ? '0sch0000000000000000001' : '0sch0000000000000000002', id === 2 ? 'PLANNED' : 'BASELINE', arity);
      })), ['R', 'T1', 'T2']);
  }

  const shared = bonsai.replace("(#10),$,#2);", "(#10,#21),$,#2);");
  eq('7d een taak die ook aan het gewone werkschema hangt, blijft', names(shared), ['R', 'T1', 'T2', 'T1-bl']);

  for (const arity of [14, 15] as const) {
    const emptyPlanned = [...head,
      schedule(2, '0sch0000000000000000001', 'PLANNED', arity), schedule(3, '0sch0000000000000000002', 'BASELINE', arity),
      task(10, 'A'), task(11, 'B'),
      "#31=IFCRELASSIGNSTOCONTROL('0rel0000000000000000002',$,$,$,(#10,#11),$,#3);", ...tail].join('\n');
    eq(`7e leeg gewoon werkschema naast een gevuld baselineschema (${arity} argumenten): de taken blijven`,
      names(emptyPlanned), ['A', 'B']);
  }
}

{
  const combined = readFileSync(join(HERE, 'fixtures', 'ifc-arity-oude-writer-merged.ifc'), 'utf8');
  let blocked = false;
  try { readIFC(combined); }
  catch (error) { blocked = error instanceof IfcParseError && error.reason === 'building-model'; }
  ok('8 voorpoort: oorspronkelijke 4D-fixture wordt geweigerd', blocked);
  const modelLines = combined.split('\n').filter(line => /^#(?:6=IFCSITE|8=IFCWALL)\(/.test(line));
  eq('8 fixture bevat precies de twee bekende modelregels', modelLines.length, 2);
  const MERGED = combined.split('\n').filter(line => !modelLines.includes(line)).join('\n');
  const all = lines(MERGED);
  const ofType = (...types: string[]) => all.filter(l => types.includes(l.type));
  eq('8a fixture: elke kalender heeft 9 argumenten en een lijst op Identification (5)',
    ofType('IFCWORKCALENDAR').map(l => [l.args.length, l.args[5].trim().startsWith('(')]), Array(4).fill([9, true]));
  eq('8b fixture: werkplan en werkschema\'s hebben 14 argumenten en tekst op PredefinedType (13)',
    ofType('IFCWORKPLAN', 'IFCWORKSCHEDULE').map(l => [l.args.length, l.args[13].trim().startsWith("'")]), Array(4).fill([14, true]));

  const r = readIFC(MERGED);
  const libByName = (res: ImportResult, name: string) => (res.resourceCalendars ?? []).find(c => c.name === name);
  const LIB = ['Tweeploegen', 'Nachtploeg', 'Eigen rooster'];
  eq('8c taken in de volgorde van het origineel', r.tasks.map(t => t.name), rOld.tasks.map(t => t.name));
  eq('8c ouders gelijk aan het origineel', r.tasks.map(t => r.tasks.find(p => p.id === t.parentId)?.name ?? null),
    rOld.tasks.map(t => rOld.tasks.find(p => p.id === t.parentId)?.name ?? null));
  const reversedControl = OLD.replace(/^(#272=IFCRELASSIGNSTOCONTROL\([^(]*\()([^)]*)\)/m, (_, head: string, members: string) => `${head}${members.split(',').reverse().join(',')})`);
  ok('8c tegenproef: de leden van #272 omgekeerd', reversedControl !== OLD);
  eq('8c de leden van IfcRelAssignsToControl zijn een verzameling: omgekeerd leest gelijk aan het origineel',
    readIFC(reversedControl).tasks.map(t => [t.name, t.wbsCode]), rOld.tasks.map(t => [t.name, t.wbsCode]));
  eq('8d projectkalender: de 18 feestdagen en de werkende uitzondering van het origineel',
    [r.calendar.holidays, r.calendar.workingExceptions], [rOld.calendar.holidays, rOld.calendar.workingExceptions]);
  const repairsOf = (res: ImportResult) => res.ifcWorkingExceptionRepairs?.map(({ calendarId, calendar, exceptions }) =>
    ({ calendarId: calendarId === res.calendar.id ? 'project' : libByName(res, calendar)?.id === calendarId ? 'bibliotheek' : calendarId, calendar, exceptions }));
  const PROJECT_EMPTIED = { calendarId: 'project', calendar: 'Construction calendar NL', exceptions: [] };
  const BOTH_REPAIRED = [{ calendarId: 'project', calendar: 'Construction calendar NL', exceptions: ['Inhaalzaterdag'] },
    { calendarId: 'bibliotheek', calendar: 'Tweeploegen', exceptions: ['Zaterdagdienst'] }];
  eq('8d de lezer noemt de herstelde werkende uitzonderingen', repairsOf(r), BOTH_REPAIRED);
  const swapped = MERGED.replace(/#(37|265)(?![0-9])/g, (_, n: string) => n === '37' ? '#265' : '#37');
  for (const [label, text] of [['een verouderd id valt op een feestdag van dezelfde kalender', swapped],
    ['en een tweede verouderd id erbij', swapped.replace(`IFCTEXT('["37"]')`, `IFCTEXT('["37","999"]')`)]] as const) {
    const res = readIFC(text);
    eq(`8d ${label}: de feestdag blijft vrij, de werkende uitzondering werkt, beide kalenders hersteld`,
      [res.calendar.holidays, res.calendar.workingExceptions, libByName(res, 'Tweeploegen')?.workingExceptions, repairsOf(res)],
      [rOld.calendar.holidays, rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, BOTH_REPAIRED]);
  }
  const normalHours = (text: string, line: RegExp) => {
    const out = text.replace(line, m => m.replace(/,\(#[0-9]+\)\);$/, ',$);'));
    ok(`8d gewone uren: ${line} aangepast`, out !== text);
    return out;
  };
  const oldNormal = readIFC(normalHours(OLD, /^#36=IFCRECURRENCEPATTERN\(.*\);$/m));
  const mergedNormal = readIFC(normalHours(MERGED, /^#283=IFCRECURRENCEPATTERN\(.*\);$/m));
  eq('8d een werkende uitzondering met de gewone uren (dagelijks patroon zonder perioden) werkt ook na hernummeren',
    [mergedNormal.calendar.holidays, mergedNormal.calendar.workingExceptions, repairsOf(mergedNormal)],
    [oldNormal.calendar.holidays, [{ name: 'Inhaalzaterdag', startDate: '2027-06-12', endDate: '2027-06-12' }], BOTH_REPAIRED]);
  eq('8d het origineel met de gewone uren leest zo ook', oldNormal.calendar.workingExceptions,
    [{ name: 'Inhaalzaterdag', startDate: '2027-06-12', endDate: '2027-06-12' }]);
  const resolving = readIFC(MERGED.replace(`IFCTEXT('["37"]')`, `IFCTEXT('["284"]')`).replace(`IFCTEXT('["192"]')`, `IFCTEXT('["358"]')`));
  eq('8d tegenproef: kloppende ids lezen gelijk, zonder herstel',
    [resolving.calendar.workingExceptions, libByName(resolving, 'Tweeploegen')?.workingExceptions, resolving.ifcWorkingExceptionRepairs],
    [rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, undefined]);
  const repairNotices = async (text: string, flags: { ifcForeignContent: boolean }) => (await openInStore(new TextEncoder().encode(text), 'samengevoegd.ifc', flags))
    .store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.ifcWorkingExceptionsRepaired').map(n => [n.severity, n.sticky ?? false, n.params]);
  const repairNotice = [['info', true, { count: 2, items: 'Inhaalzaterdag (Construction calendar NL); Zaterdagdienst (Tweeploegen)' }]];
  eq('8d openen in de app meldt het herstel eenmaal, met de vlag uit', await repairNotices(MERGED, { ifcForeignContent: false }), repairNotice);
  eq('8d openen met gebouwmodel en de vlag aan meldt het herstel eenmaal', await repairNotices(combined, { ifcForeignContent: true }), repairNotice);
  eq('8d tegenproef: kloppende ids geven geen melding',
    await repairNotices(MERGED.replace(`IFCTEXT('["37"]')`, `IFCTEXT('["284"]')`).replace(`IFCTEXT('["192"]')`, `IFCTEXT('["358"]')`), { ifcForeignContent: false }), []);
  const emptyIds = readIFC(MERGED.replace(`IFCTEXT('["37"]')`, `IFCTEXT('[]')`));
  eq('8d tegenproef: een lege lijst laat de uitzondering met werktijden een vrije dag, zoals main',
    [emptyIds.calendar.holidays.length, emptyIds.calendar.workingExceptions?.length ?? 0], [19, 0]);
  const WEEKLY_283 = ['#283=IFCRECURRENCEPATTERN(.DAILY.,$,$,$,$,$,$,(#282));', '#283=IFCRECURRENCEPATTERN(.WEEKLY.,$,(6),$,$,$,$,(#282));'] as const;
  const fixedIds = MERGED.replace(`IFCTEXT('["37"]')`, `IFCTEXT('["284"]')`).replace(`IFCTEXT('["192"]')`, `IFCTEXT('["358"]')`);
  const weeklyListed = fixedIds.replace(...WEEKLY_283);
  const weeklyUnlisted = MERGED.replace(...WEEKLY_283);
  ok('8d wekelijks patroon: #283 aangepast', weeklyListed !== fixedIds && weeklyUnlisted !== MERGED);
  const listedWeekly = readIFC(weeklyListed);
  eq('8d een kloppend id op een wekelijks patroon met werktijd werkt, zonder herstel, zoals main',
    [listedWeekly.calendar.holidays, listedWeekly.calendar.workingExceptions, listedWeekly.ifcWorkingExceptionRepairs],
    [rOld.calendar.holidays, rOld.calendar.workingExceptions, undefined]);
  eq('8d een kloppend id op een wekelijks patroon geeft geen melding', await repairNotices(weeklyListed, { ifcForeignContent: false }), []);
  const unlistedWeekly = readIFC(weeklyUnlisted);
  eq('8d herstelregel: een uitzondering die de oude writer niet zo schreef (wekelijks) wordt niet als werkend afgeleid',
    [unlistedWeekly.calendar.holidays.some(h => h.name === 'Inhaalzaterdag'), unlistedWeekly.calendar.workingExceptions,
      libByName(unlistedWeekly, 'Tweeploegen')?.workingExceptions, repairsOf(unlistedWeekly)],
    [true, undefined, libByName(rOld, 'Tweeploegen')?.workingExceptions, [PROJECT_EMPTIED, BOTH_REPAIRED[1]]]);
  eq('8d herstelregel: de melding noemt de werkende uitzondering en de kalender waar geen uitzondering meer werkt',
    await repairNotices(weeklyUnlisted, { ifcForeignContent: false }), [['info', true, { count: 1, items: 'Zaterdagdienst (Tweeploegen)' }]]);
  eq('8d herstelregel: de kalender zonder werkende uitzondering als detailregel',
    (await openInStore(new TextEncoder().encode(weeklyUnlisted), 'samengevoegd.ifc', { ifcForeignContent: false })).store.getState().ui.notifications
      .filter(n => n.messageKey === 'notifications.ifcWorkingExceptionsRepaired').map(n => n.detailLines),
    [[{ messageKey: 'notifications.ifcWorkingExceptionsRepairedNone', params: { count: 1, calendars: 'Construction calendar NL' } }]]);
  const invalidListed = MERGED.replace(`IFCTEXT('["37"]')`, `IFCTEXT('["284","265"]')`).replace(`IFCTEXT('["192"]')`, `IFCTEXT('["358"]')`);
  const dropped = readIFC(invalidListed);
  eq('8d een id op een feestdag naast een kloppend id: de feestdag blijft vrij, en de kalender telt als hersteld',
    [dropped.calendar.holidays, dropped.calendar.workingExceptions, libByName(dropped, 'Tweeploegen')?.workingExceptions, repairsOf(dropped)],
    [rOld.calendar.holidays, rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, [BOTH_REPAIRED[0]]]);
  eq('8d een weggelaten ongeldig id wordt gemeld', await repairNotices(invalidListed, { ifcForeignContent: false }),
    [['info', true, { count: 1, items: 'Inhaalzaterdag (Construction calendar NL)' }]]);
  const opsHeader = MERGED.replace(/^FILE_NAME\(.*\);$/m, OLD.match(/^FILE_NAME\(.*\);$/m)![0]);
  ok('8c tegenproef: de FILE_NAME-kop van de oude OPS-writer in het samengevoegde bestand', opsHeader !== MERGED && opsHeader.includes("'Open Planner Studio 0.1'"));
  eq('8c een OPS-kop houdt het herstel van de volgorde niet tegen', readIFC(opsHeader).tasks.map(t => [t.name, t.wbsCode]), rOld.tasks.map(t => [t.name, t.wbsCode]));
  const firstTask = OLD.match(/^#49=IFCTASK\(.*\r?\n/m)![0];
  const movedTask = OLD.replace(firstTask, '').replace(/^#88=IFCRELNESTS/m, `${firstTask}#88=IFCRELNESTS`);
  ok('8c tegenproef: #49 staat na de andere taken, de nests ongewijzigd', movedTask.indexOf(firstTask) > movedTask.indexOf('#87=IFCTASK(') && movedTask.length === OLD.length);
  eq('8c taken buiten hun STEP-volgorde met oplopende nests: de volgorde komt uit de nests',
    readIFC(movedTask).tasks.map(t => [t.name, t.wbsCode]), rOld.tasks.map(t => [t.name, t.wbsCode]));
  const variant = (label: string, edit: (text: string) => string) => {
    const planning = edit(MERGED), model = edit(combined);
    ok(`8o ${label}: tegenproef, het bestand is aangepast`, planning !== MERGED && model !== combined);
    return { planning, model };
  };
  const shown = (st: { calendar: ImportResult['calendar']; calendars: readonly ImportResult['calendar'][] }) =>
    [st.calendar.holidays, st.calendar.workingExceptions ?? [], st.calendars.find(c => c.name === 'Tweeploegen')?.workingExceptions ?? []];
  const noticesOf = (st: { ui: { notifications: readonly { messageKey: string; params?: unknown; detailLines?: unknown }[] } }) =>
    st.ui.notifications.filter(n => n.messageKey.startsWith('notifications.ifcWorkingExceptionsRepaired')).map(n => [n.messageKey, n.params, n.detailLines ?? null]);
  const idLists = (text: string) => {
    const name = (id: string) => /^#\d+=IFCWORKTIME\('([^']*)'/.exec(text.split('\n').find(l => l.startsWith(`#${id}=`)) ?? '')?.[1];
    return text.split('\n').filter(l => l.includes("'WorkingExceptionIds'"))
      .map(l => (JSON.parse(/IFCTEXT\('([^']*)'\)/.exec(l)?.[1] ?? 'null') as string[] | null)?.map(name));
  };
  async function openSaveReopen(label: string, files: { planning: string; model: string }, want: { ids: readonly (readonly string[])[]; notices: unknown[]; refusal?: string }) {
    for (const [route, text, flags] of [['vlag uit', files.planning, { ifcForeignContent: false }], ['vlag aan met gebouwmodel', files.model, { ifcForeignContent: true }]] as const) {
      const { store, snapshot } = await openInStore(new TextEncoder().encode(text), 'samengevoegd.ifc', flags);
      const opened = shown(store.getState());
      eq(`8o ${label}, ${route}: de melding bij openen`, noticesOf(store.getState()), want.notices);
      store.getState().setProject({ description: 'Omschrijving gewijzigd na het samenvoegen' });
      const d = snapshot(store);
      let out: string;
      const refusal = d.ifcSource?.foreign ? want.refusal : undefined;
      try {
        out = d.ifcSource?.foreign ? new TextDecoder('latin1').decode((await prepareIfcWrite(d, d.ifcSource)).bytes) : writeIFC(d);
      } catch (error) {
        const details = ((error as { cases?: { detail: string }[] }).cases ?? []).map(c => c.detail);
        ok(`8o ${label}, ${route}: ${refusal === undefined ? 'Opslaan als na een gewijzigde omschrijving schrijft' : `weigert met ${refusal}`} (${details.join(' | ').slice(0, 600) || String(error)})`,
          refusal !== undefined && error instanceof MergeNeedsPhase2Error && details[0] === refusal);
        continue;
      }
      ok(`8o ${label}, ${route}: ${refusal === undefined ? 'schrijft' : `weigert met ${refusal}`}`, refusal === undefined);
      eq(`8o ${label}, ${route}: WorkingExceptionIds na opslaan noemen de werkende uitzonderingen`, idLists(out), want.ids);
      const again = await openInStore(new TextEncoder().encode(out), 'heropend.ifc', flags);
      eq(`8o ${label}, ${route}: heropend zoals geopend, zonder herstelmelding`, [shown(again.store.getState()), noticesOf(again.store.getState())], [opened, []]);
    }
  }
  const DAILY_283 = '#283=IFCRECURRENCEPATTERN(.DAILY.,$,$,$,$,$,$,(#282));';
  const INHAAL_284 = "#284=IFCWORKTIME('Inhaalzaterdag',.PREDICTED.,$,#283,'2027-06-12','2027-06-12');";
  const BOTH_NOTICE = [['notifications.ifcWorkingExceptionsRepaired', { count: 2, items: 'Inhaalzaterdag (Construction calendar NL); Zaterdagdienst (Tweeploegen)' }, null]];
  for (const [label, edit] of [
    ['dagelijks patroon met interval 1', (t: string) => t.replace(DAILY_283, DAILY_283.replace(',$,$,(#282)', ',1,$,(#282)'))],
    ['uitzondering met alleen een startdatum', (t: string) => t.replace(INHAAL_284, INHAAL_284.replace(",'2027-06-12');", ',$);'))],
  ] as const) {
    const files = variant(label, edit);
    const res = readIFC(files.planning);
    eq(`8o ${label}: de werkende uitzondering werkt na hernummeren, zoals het origineel`,
      [res.calendar.holidays, res.calendar.workingExceptions, libByName(res, 'Tweeploegen')?.workingExceptions, repairsOf(res)],
      [rOld.calendar.holidays, rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, BOTH_REPAIRED]);
    await openSaveReopen(label, files, { ids: [['Inhaalzaterdag'], ['Zaterdagdienst']], notices: BOTH_NOTICE });
  }
  for (const [label, edit] of [
    ['dagelijks patroon met interval 2', (t: string) => t.replace(DAILY_283, DAILY_283.replace(',$,$,(#282)', ',2,$,(#282)'))],
    ['dagelijks patroon met een aantal herhalingen', (t: string) => t.replace(DAILY_283, DAILY_283.replace(',$,(#282)', ',1,(#282)'))],
  ] as const) {
    const res = readIFC(variant(label, edit).planning);
    eq(`8o ${label}: een beperking die het rooster verandert, valt buiten de herstelregel`,
      [res.calendar.holidays.some(h => h.name === 'Inhaalzaterdag'), res.calendar.workingExceptions, repairsOf(res)],
      [true, undefined, [PROJECT_EMPTIED, BOTH_REPAIRED[1]]]);
  }
  const FIXED_IDS = (t: string) => t.replace(`IFCTEXT('["192"]')`, `IFCTEXT('["358"]')`);
  const HOLIDAY_265 = "#265=IFCWORKTIME('Construction holiday (northern region)',.PREDICTED.,$,$,'2027-07-26','2027-08-15');";
  {
    const label = 'een id op een feestdag met een wekelijks patroon zonder bruikbare periode';
    const files = variant(label, t => FIXED_IDS(t).replace(`IFCTEXT('["37"]')`, `IFCTEXT('["265"]')`)
      .replace(HOLIDAY_265, `${HOLIDAY_265.replace(",$,$,'2027-07-26'", ",$,#9001,'2027-07-26'")}\n#9001=IFCRECURRENCEPATTERN(.WEEKLY.,$,(1,2,3,4,5),$,$,$,$,(#276));`));
    const res = readIFC(files.planning);
    eq(`8o ${label}: de feestdag blijft vrij, de werkende uitzondering werkt, de projectkalender hersteld`,
      [res.calendar.holidays, res.calendar.workingExceptions, repairsOf(res)],
      [rOld.calendar.holidays, rOld.calendar.workingExceptions, [BOTH_REPAIRED[0]]]);
    await openSaveReopen(label, files, { ids: [['Inhaalzaterdag'], ['Zaterdagdienst']],
      notices: [['notifications.ifcWorkingExceptionsRepaired', { count: 1, items: 'Inhaalzaterdag (Construction calendar NL)' }, null]],
      refusal: 'IFCWORKTIME #265, argument 3: #9001 → $' });
  }
  {
    const label = 'een herstel dat geen werkende uitzondering overlaat';
    const files = variant(label, t => FIXED_IDS(t).replace(`IFCTEXT('["37"]')`, `IFCTEXT('["265"]')`).replace(INHAAL_284, INHAAL_284.replace(',#283,', ',$,')));
    const res = readIFC(files.planning);
    eq(`8o ${label}: de kalender telt als hersteld, zonder uitzonderingen`,
      [res.calendar.holidays.some(h => h.name === 'Inhaalzaterdag'), res.calendar.workingExceptions, repairsOf(res)],
      [true, undefined, [PROJECT_EMPTIED]]);
    await openSaveReopen(label, files, { ids: [['Zaterdagdienst']],
      notices: [['notifications.ifcWorkingExceptionsRepairedNone', { count: 1, calendars: 'Construction calendar NL' }, null]] });
  }
  for (const [label, edit] of [
    ['een begintijd met een STEP-escape', (t: string) => t.replace("#282=IFCTIMEPERIOD('07:00:00'", "#282=IFCTIMEPERIOD('\\X2\\0030\\X0\\7:00:00'")],
    ['een eindtijd en een datum met een STEP-escape', (t: string) => t.replace("'12:00:00');", "'1\\X\\32:00:00');")
      .replace(INHAAL_284, INHAAL_284.replace("'2027-06-12');", "'\\X2\\0032\\X0\\027-06-12');"))],
  ] as const) {
    const files = variant(label, edit);
    const res = readIFC(files.planning);
    eq(`8o ${label}: de werkende uitzondering werkt van 07:00 tot 12:00, zoals het origineel`,
      [res.calendar.holidays, res.calendar.workingExceptions, libByName(res, 'Tweeploegen')?.workingExceptions, repairsOf(res)],
      [rOld.calendar.holidays, rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, BOTH_REPAIRED]);
    await openSaveReopen(label, files, { ids: [['Inhaalzaterdag'], ['Zaterdagdienst']], notices: BOTH_NOTICE });
  }
  for (const [form, periods] of [['een verwijzing tussen aanhalingstekens', "('#282')"], ['een geneste lijst', '((#282))']] as const) {
    const label = `een feestdag met een dagelijks patroon met ${form} als periode`;
    const files = variant(label, t => t.replace(HOLIDAY_265,
      `${HOLIDAY_265.replace(",$,$,'2027-07-26'", ",$,#9002,'2027-07-26'")}\n#9002=IFCRECURRENCEPATTERN(.DAILY.,$,$,$,$,$,$,${periods});`));
    const res = readIFC(files.planning);
    eq(`8o ${label}: de feestdag blijft vrij, de werkende uitzondering werkt`,
      [res.calendar.holidays, res.calendar.workingExceptions, libByName(res, 'Tweeploegen')?.workingExceptions, repairsOf(res)],
      [rOld.calendar.holidays, rOld.calendar.workingExceptions, libByName(rOld, 'Tweeploegen')?.workingExceptions, BOTH_REPAIRED]);
    await openSaveReopen(label, files, { ids: [['Inhaalzaterdag'], ['Zaterdagdienst']], notices: BOTH_NOTICE,
      refusal: 'IFCWORKTIME #265, argument 3: #9002 → $' });
  }
  ok('8e projectkalender: elke feestdag van het origineel is er',
    rOld.calendar.holidays.every(h => r.calendar.holidays.some(m => isDeepStrictEqual(m, h))));
  eq('8f projectkalender: werkdagen, werkuren 07–16 en banden gelijk aan het origineel',
    [r.calendar.workDays, r.calendar.workStartHour, r.calendar.workEndHour, r.calendar.workTime],
    [rOld.calendar.workDays, 7, 16, rOld.calendar.workTime]);
  eq('8g bibliotheek: feestdagen en werkende uitzonderingen per kalender gelijk aan het origineel',
    LIB.map(n => [libByName(r, n)?.holidays, libByName(r, n)?.workingExceptions]),
    LIB.map(n => [libByName(rOld, n)?.holidays, libByName(rOld, n)?.workingExceptions]));
  eq('8h bibliotheek: werkdagen en banden gelijk aan het origineel',
    LIB.map(n => [libByName(r, n)?.workDays, libByName(r, n)?.workTime]),
    LIB.map(n => [libByName(rOld, n)?.workDays, libByName(rOld, n)?.workTime]));
  eq('8i baselines', (r.baselines ?? []).map(b => b.name), ['Baseline plan', 'Herplanning']);
  eq('8j projectstart uit het pset', r.project.startDate, '2027-05-06');
  const noPset = readIFC(withoutProjectDates(MERGED)).project;
  eq('8k zonder pset: start en einde uit het werkplan, gelijk aan het origineel', [noPset.startDate, noPset.endDate], ['2027-05-06', '2027-05-13']);

  const schemaForm = rewrite(
    rewrite(MERGED, t => t === 'IFCWORKCALENDAR', a => [...a.slice(0, 5), '$', a[5], a[6], '$']),
    t => t === 'IFCWORKPLAN' || t === 'IFCWORKSCHEDULE', a => [...a.slice(0, 11), a[12], a[13], '$']);
  same('8l samengevoegd bestand leest gelijk aan dezelfde inhoud in schema-indeling', r, readIFC(schemaForm));

  const add2 = readIFC(MERGED.replace("FILE_SCHEMA(('IFC4'));", "FILE_SCHEMA(('IFC4X3_ADD2'));"));
  eq('8m ADD2-kop: zelfde kalenders en taken', [add2.calendar, add2.resourceCalendars, add2.tasks.length],
    [r.calendar, r.resourceCalendars, r.tasks.length]);

  const withIdentification = rewrite(NEW, t => t === 'IFCWORKCALENDAR', a => [...a.slice(0, 5), "'KAL-1'", ...a.slice(6)]);
  same('8n tegenproef: tekst op Identification verandert niets', readIFC(withIdentification), readIFC(NEW));
}

if (diffs.length === 0) {
  console.log(`OK  ifc-legacy-arity: alle checks groen (${checks})`);
  checkVoltooid();
  process.exit(0);
} else {
  console.log(`XX  ifc-legacy-arity: ${diffs.length} afwijking(en) van ${checks}`);
  for (const d of diffs) console.log(`   - ${d}`);
  process.exit(1);
}
