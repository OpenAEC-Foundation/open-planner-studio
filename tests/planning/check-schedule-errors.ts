// Solverfouten in de UI-taal (review taakmutaties, bijvangst B) — headless tegen de echte solver en
// een geïsoleerde storecontext.
//
// De fout: "Ongeldige startdatum voor taak …" (Nederlands) en "Circular dependency detected"
// (Engels) verschenen ongeacht de UI-taal, want de solver leverde alleen een vaste tekst. Nu levert
// hij óók een code + parameters (`CPMResult.errorInfo`) en vertaalt de UI via `scheduleErrors.*`.
// Deze batterij pint vast:
//   1. elke guard in `solve()` levert de juiste code (+ taak/kring) én letterlijk de Engelse
//      `error`-tekst — MCP-tools, extensies en `mapTransactionError` lezen die;
//   2. elke code heeft in alle talen een niet-lege tekst met de juiste placeholder;
//   3. de melding en het waarschuwingenpaneel dragen de code, en vertalen naar de gekozen taal.
import i18next from 'i18next';
import ar from '@/i18n/locales/ar/common.json';
import de from '@/i18n/locales/de/common.json';
import en from '@/i18n/locales/en/common.json';
import { makeBands } from '@/utils/effectiveWorkTime';
import es from '@/i18n/locales/es/common.json';
import fa from '@/i18n/locales/fa/common.json';
import fr from '@/i18n/locales/fr/common.json';
import it from '@/i18n/locales/it/common.json';
import ja from '@/i18n/locales/ja/common.json';
import ko from '@/i18n/locales/ko/common.json';
import nl from '@/i18n/locales/nl/common.json';
import pl from '@/i18n/locales/pl/common.json';
import pt from '@/i18n/locales/pt/common.json';
import tr from '@/i18n/locales/tr/common.json';
import zh from '@/i18n/locales/zh/common.json';
import { LOCALES } from '../../scripts/i18n-tools';
import ru_ from '@/i18n/locales/ru/common.json';
import uk_ from '@/i18n/locales/uk/common.json';
import cs_ from '@/i18n/locales/cs/common.json';
import sk_ from '@/i18n/locales/sk/common.json';
import sr_ from '@/i18n/locales/sr/common.json';
import hr_ from '@/i18n/locales/hr/common.json';
import bg_ from '@/i18n/locales/bg/common.json';
import hu_ from '@/i18n/locales/hu/common.json';
import ro_ from '@/i18n/locales/ro/common.json';
import sv_ from '@/i18n/locales/sv/common.json';
import nb_ from '@/i18n/locales/nb/common.json';
import da_ from '@/i18n/locales/da/common.json';
import fi_ from '@/i18n/locales/fi/common.json';
import lo from '@/i18n/locales/lo/common.json';
import ptBR_ from '@/i18n/locales/pt-BR/common.json';
import { createAppStoreContext } from '@/state/appStore';
import { solveProject } from '@/engine/scheduler/solveProject';
import { opsSolveInput } from './legacySolveOptions';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import { collectScheduleWarnings } from '@/engine/scheduler/scheduleWarnings';
import { SCHEDULE_ERROR_CODES, scheduleErrorText } from '@/i18n/scheduleErrors';
import { scheduleFailedNotice } from '@/state/scheduleErrorNotice';
import type { CPMResult, ScheduleErrorCode } from '@/engine/scheduler/CPMSolver';
import type { Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};
const truthy = (label: string, got: unknown) => { checks++; if (!got) diffs.push(`${label}: verwacht waar, kreeg ${JSON.stringify(got)}`); };

// ── 1. Elke guard: code + parameters, en de Engelse technische tekst ─────────────────────────────
function task(id: string, name: string, time: Partial<Task['time']> = {}): Task {
  return {
    id, name, parentId: null, childIds: [], wbsCode: id, isMilestone: false, status: 'NOT_STARTED',
    time: { ...createDefaultTaskTime('2026-03-02', 5), ...time },
  } as unknown as Task;
}
function solve(tasks: Task[], sequences: Sequence[] = [], calendar: WorkCalendar = createDefaultCalendar()): CPMResult {
  return solveProject(opsSolveInput({ tasks, sequences, calendar, calendars: [calendar] }));
}
const fs = (id: string, p: string, s: string): Sequence => ({ id, predecessorId: p, successorId: s, type: 'FINISH_START', lagDays: 0 });

const noWorkDays: WorkCalendar = { ...createDefaultCalendar(), workDays: [] };
/** Een kalender waar geen werkblok uit af te leiden valt (0 uur per dag): een WORKTIME-urentaak kan
 *  daar niet rekenen, terwijl de werkdagen-guard ervoor nog slaagt. */
const bandless: WorkCalendar = { ...createDefaultCalendar(), workTime: undefined, hoursPerDay: 0 };

const cases: { code: ScheduleErrorCode; result: CPMResult; legacy: string; info: object }[] = [
  {
    code: 'cycle',
    result: solve([task('a', 'Fundering'), task('b', 'Wanden')], [fs('s1', 'a', 'b'), fs('s2', 'b', 'a')]),
    legacy: '', // hieronder apart: de kringrichting hangt van de detectie af
    info: {},
  },
  { code: 'noWorkingDays', result: solve([task('a', 'Fundering')], [], noWorkDays),
    legacy: 'Calendar has no working days configured', info: { code: 'noWorkingDays' } },
  { code: 'invalidDayDuration', result: solve([task('a', 'Fundering', { scheduleDuration: -1 })]),
    legacy: 'Invalid day duration for task "Fundering"', info: { code: 'invalidDayDuration', taskName: 'Fundering' } },
  { code: 'invalidHourDuration', result: solve([task('a', 'Stellen', { durationUnit: 'hours', durationMinutes: Number.NaN })]),
    legacy: 'Invalid hour duration for task "Stellen"', info: { code: 'invalidHourDuration', taskName: 'Stellen' } },
  { code: 'hourTaskWithoutWorkHours', result: solve([task('a', 'Stellen', { durationUnit: 'hours', durationMinutes: 240, durationType: 'WORKTIME' })], [], bandless),
    legacy: 'Hour-based task "Stellen" has no valid working hours in its calendar', info: { code: 'hourTaskWithoutWorkHours', taskName: 'Stellen' } },
  // F6 (alleen uren): zonder dagpad kan ook een dagtaak niet op zo'n kalender rekenen. De projectkalender
  // zelf zonder werktijd stopt de solve ook als geen taak hem gebruikt (statusdatum, projectstart, lag).
  { code: 'taskWithoutWorkHours', result: solve([task('a', 'Fundering')], [], bandless),
    legacy: 'Task "Fundering" has no valid working hours in its calendar', info: { code: 'taskWithoutWorkHours', taskName: 'Fundering' } },
  { code: 'calendarWithoutWorkTime', result: solve([task('a', 'Wand A bouwen')], [],
      { ...createDefaultCalendar(), name: 'Werkweek', workTime: makeBands([], []) }),
    legacy: 'Cannot schedule task "Wand A bouwen" until working hours are set in calendar "Werkweek"',
    info: { code: 'calendarWithoutWorkTime', taskName: 'Wand A bouwen', calendarName: 'Werkweek' } },
  { code: 'noWorkingHours', result: solveProject(opsSolveInput({ tasks: [{ ...task('a', 'Fundering'), calendarId: 'cal-eigen' } as Task], sequences: [],
      calendar: bandless, calendars: [bandless, { ...createDefaultCalendar(), id: 'cal-eigen' }] })),
    legacy: 'Project calendar has no valid working hours', info: { code: 'noWorkingHours' } },
  { code: 'invalidStartDate', result: solve([task('a', 'Grondwerk', { scheduleStart: '' })]),
    legacy: 'Invalid start date for task "Grondwerk"', info: { code: 'invalidStartDate', taskName: 'Grondwerk' } },
];
eq('1.0 elke code heeft een solvergeval in deze batterij', cases.map((c) => c.code).sort(), [...SCHEDULE_ERROR_CODES].sort());
for (const c of cases) {
  eq(`1 ${c.code}: errorInfo.code`, c.result.errorInfo?.code, c.code);
  if (c.code === 'cycle') continue;
  eq(`1 ${c.code}: errorInfo compleet`, c.result.errorInfo, c.info);
  eq(`1 ${c.code}: de technische error-tekst is Engels`, c.result.error, c.legacy);
}
const cyc = cases[0].result;
const names = cyc.errorInfo?.cycleNames ?? [];
eq('1 cycle: de kring is gesloten en noemt beide taken', [names[0] === names[names.length - 1], [...new Set(names)].sort()], [true, ['Fundering', 'Wanden']]);
eq('1 cycle: de technische error-tekst is Engels', cyc.error, `Circular dependency detected: ${names.join(' -> ')}`);
// `mapTransactionError` (MCP) herkent een kring aan deze woorden; die module sleept de i18n-config
// mee (DOM nodig), dus hier de regex zelf — de MCP-suite dekt de functie.
truthy('1 cycle: MCP herkent de kring nog aan de tekst', /circular dependency/i.test(cyc.error ?? ''));
eq('1 geen fout ⇒ geen errorInfo', solve([task('a', 'Fundering')]).errorInfo, undefined);
{
  const drogen = (id: string) => task(id, 'Drogen', { durationType: 'ELAPSEDTIME', scheduleStart: '2026-03-02T09:00' });
  const chain = (lag: Partial<Sequence>) => solve([drogen('a'), drogen('b')], [{ ...fs('s1', 'a', 'b'), ...lag }], noWorkDays);
  eq('1 alleen kloktijd op een kalender zonder werkdagen rekent door', chain({}).tasks.get('b')?.earlyFinish, '2026-03-12T09:00');
  eq('1 een werktijdlag op die kalender blijft een fout', chain({ lagDays: 2 }).errorInfo?.code, 'calendarWithoutWorkTime');
}

// ── 2. Elke code heeft in alle talen een tekst met de juiste placeholder ──────────────
const COMMON: Record<string, { scheduleErrors?: Record<string, unknown> }> = {
  nl, en, fr, de, es, zh, it, pt, pl, tr, ar, ja, ko, fa,
  ru: ru_, uk: uk_, cs: cs_, sk: sk_, sr: sr_, hr: hr_, bg: bg_,
  hu: hu_, ro: ro_, sv: sv_, nb: nb_, da: da_, fi: fi_, lo, 'pt-BR': ptBR_,
};
const locales = Object.keys(COMMON);
eq('2.0 alle talen uit LOCALES', [...locales].sort(), [...LOCALES].sort());
for (const l of locales) {
  const block = COMMON[l].scheduleErrors ?? {};
  for (const code of SCHEDULE_ERROR_CODES) {
    const text: unknown = block[code];
    // Besluit B5 (2026-10-10): een andere taal dan nl/en mag de tekst nog missen (de app valt terug op en,
    // de vertaalstraat vult hem vóór een release); wat er wél staat, moet kloppen.
    if (text === undefined && l !== 'nl' && l !== 'en') continue;
    truthy(`2 ${l}: scheduleErrors.${code} bestaat`, typeof text === 'string' && text.trim() !== '');
    const want = code === 'cycle' ? ['{{path}}'] : code === 'noWorkingDays' || code === 'noWorkingHours' ? []
      : code === 'calendarWithoutWorkTime' ? ['{{calendar}}', '{{task}}'] : ['{{task}}'];
    eq(`2 ${l}: scheduleErrors.${code} placeholders`, (String(text).match(/\{\{\w+\}\}/g) ?? []).sort(), want);
  }
}

// ── 3. Melding, waarschuwingenpaneel en vertaling ───────────────────────────────────────────────
const translator = i18next.createInstance();
await translator.init({
  lng: 'de', fallbackLng: 'en', ns: ['common'], defaultNS: 'common', interpolation: { escapeValue: false },
  resources: { nl: { common: nl }, en: { common: en }, de: { common: de } },
});
const t = (lng: string) => translator.getFixedT(lng, 'common') as unknown as (key: string, opts?: object) => string;

const store = createAppStoreContext().store;
const S = () => store.getState();
S().newProject();
const id = S().addTask({ name: 'Grondwerk' });
store.setState((s) => {
  const x = s.tasks.find((k) => k.id === id)!;
  x.time.scheduleStart = '';
});
S().runCPM();
const notice = S().ui.notifications.find((n) => n.dedupeKey === 'cpm-error');
eq('3a de melding draagt de sleutel', notice?.detailKey, 'scheduleErrors.invalidStartDate');
eq('3b en de taak als parameter', notice?.detailParams, { task: 'Grondwerk', path: '' });
eq('3c geen rauwe (Nederlandse) tekst meer in de melding', notice?.detail, undefined);
eq('3d Engels', t('en')(notice!.detailKey!, notice!.detailParams), "Invalid start date for task 'Grondwerk'");
eq('3e Duits', t('de')(notice!.detailKey!, notice!.detailParams), "Ungültiges Startdatum für Vorgang 'Grondwerk'");
eq('3f Nederlands', t('nl')(notice!.detailKey!, notice!.detailParams), "Ongeldige startdatum voor taak 'Grondwerk'");

eq('3g kring in het Engels', scheduleErrorText(cyc, t('en')), `Circular dependency between tasks: ${names.join(' → ')}`);
eq('3h kring in het Duits', scheduleErrorText(cyc, t('de')), `Zirkelbezug zwischen Vorgängen: ${names.join(' → ')}`);
eq('3i een resultaat zonder code valt terug op de vaste tekst', scheduleErrorText({ error: 'Circular dependency detected: A → B → A' }, t('en')), 'Circular dependency detected: A → B → A');
eq('3j geen fout ⇒ lege tekst', scheduleErrorText(null, t('en')), '');
eq('3k resultaat zonder code ⇒ melding met rauwe tekst', scheduleFailedNotice({ error: 'x' })?.detail, 'x');

const warnings = collectScheduleWarnings({ tasks: [], sequences: [], resources: [], cpmResult: cyc, resourceLoadResult: null });
const errorWarning = warnings.find((w) => w.kind === 'scheduleError');
eq('3l het waarschuwingenpaneel krijgt de code mee', errorWarning?.facts.errorInfo?.code, 'cycle');

// De melding volgt een taalwissel: dezelfde notificatie, andere taal, andere tekst — geen vaste string.
S().runCPM();
eq('3m samenvouwen houdt sleutel en parameters', [S().ui.notifications.filter((n) => n.dedupeKey === 'cpm-error').length,
  S().ui.notifications.find((n) => n.dedupeKey === 'cpm-error')?.detailKey], [1, 'scheduleErrors.invalidStartDate']);

// Alleen uren (F6, review ronde 1 van #733): een kalender zonder geldige werktijd (08:00–16:00 met 24 u
// per dag) stopt F5, ook voor een kalendertijd-taak. Op main vóór F6 rekende zo'n taak in dagen. Een
// gewone taak op de projectkalender rekent dan ook niet: de hele berekening stopt.
S().newProject();
store.setState((s) => {
  s.calendars.push({ ...createDefaultCalendar(), id: 'cal-zonder-werktijd', name: 'Zonder werktijd',
    workTime: undefined, workStartHour: 8, workEndHour: 16, hoursPerDay: 24 });
});
const gewoon = S().addTask({ name: 'Bekisting' });
const uitharden = S().addTask({ name: 'Uitharden' });
store.setState((s) => {
  const x = s.tasks.find((k) => k.id === uitharden)!;
  x.calendarId = 'cal-zonder-werktijd';
  x.time.durationType = 'ELAPSEDTIME';
});
S().runCPM();
eq('3n F5 stopt met de code van de kalender zonder werktijd', S().cpmResult?.errorInfo, { code: 'taskWithoutWorkHours', taskName: 'Uitharden' });
eq('3o de melding noemt de taak', [S().ui.notifications.find((n) => n.dedupeKey === 'cpm-error')?.detailKey,
  S().ui.notifications.find((n) => n.dedupeKey === 'cpm-error')?.detailParams?.task], ['scheduleErrors.taskWithoutWorkHours', 'Uitharden']);
eq('3p de gewone taak krijgt geen resultaat', S().cpmResult?.tasks.has(gewoon) ?? false, false);

if (diffs.length) {
  console.log(`XX  schedule-errors: ${diffs.length} van de ${checks} checks FOUT`);
  for (const d of diffs) console.log(`    - ${d}`);
  process.exit(1);
}
console.log(`OK  schedule-errors: alle checks groen (${checks})`);
checkVoltooid();
