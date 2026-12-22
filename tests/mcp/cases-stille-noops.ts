import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, command, type CommandContextOverrides } from './harness';
import { getCommand } from '@/commands/registry';
import { runCommands, type CommandCall } from '@/commands/runCommands';
import { ensureFreshSchedule } from '@/commands/freshness';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import type { WorkCalendar, Holiday } from '@/types/calendar';
import { createAppStoreContext } from '@/state/appStore';
import { capturePayload } from '@/state/documentContract';

const S = () => useAppStore.getState();

S().addTask({ name: 'warmup' });
S().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    ...over,
  });
}

function mtool(name: string) {
  const def = getCommand(name);
  if (!def) throw new Error(`tool ontbreekt: ${name}`);
  return def;
}
async function call(name: string, args: unknown): Promise<CommandResult> {
  return await command(name, args, makeCtx());
}
function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data as any;
}
function rejections(res: CommandResult): { id: string; reason: string }[] {
  return (res as CommandOk).itemRejections ?? [];
}
async function read(name: string, args: unknown = {}): Promise<CommandResult> {
  return await command(name, args, makeCtx());
}
async function readOk(name: string, args: unknown = {}): Promise<any> {
  const res = await await read(name, args);
  assert(res.ok, `leestool ${name} gaf een fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data;
}
function expectValidation(res: CommandResult, needle: string, what: string): void {
  assert(!res.ok, `${what}: verwachtte een fout, kreeg ok`);
  const err = res as { ok: false; code?: string; error: string };
  assertEq(err.code, 'VALIDATION', `${what}: foutcode`);
  assert(err.error.includes(needle), `${what}: boodschap moet '${needle}' noemen, kreeg: ${err.error}`);
}

const CLEAN_WORKDAYS = [1, 2, 3, 4, 5];
function cleanProject(holidays: Holiday[] = []): void {
  S().newProject();
  const base = S().calendar;
  S().setCalendar({ ...base, workDays: [...CLEAN_WORKDAYS], holidays: [...holidays] } as WorkCalendar);
  S().setProject({ startDate: '2026-06-01', name: 'Stille-noop-testproject' });
}

const VORST: Holiday = { name: 'Vorstverlet', startDate: '2026-06-10', endDate: '2026-06-10' };
const SLUITING: Holiday = { name: 'Bedrijfssluiting', startDate: '2026-07-20', endDate: '2026-07-24' };

test('K6: `rawHolidays: []` in toevoeg-modus ⇒ zachte weigering, GEEN transactie, feestdagen onaangeroerd', async () => {
  cleanProject([VORST, SLUITING]);
  const calId = S().calendar.id;
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;

  const res = await call('calendar.update', { calendars: [{ id: calId, rawHolidays: [] }] });

  const rej = rejections(res);
  assertEq(rej.length, 1, 'precies één zachte weigering');
  assert(/empty|replace/i.test(rej[0].reason), `weigering moet de lege lijst benoemen: ${rej[0].reason}`);
  assertEq(okData(res).calendars.length, 0, 'geen enkele kalender-rij gemeld als gewijzigd');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'lege-batch-snelpad: geen undo-snapshot voor een no-op');
  assertEq(S().calendar.holidays.length, 2, 'feestdagen onaangeroerd');
});

test('K6: `holidaysMode: "replace"` VERVANGT de lijst — een feestdag kan echt worden verwijderd', async () => {
  cleanProject([VORST, SLUITING]);
  const calId = S().calendar.id;

  const res = await call('calendar.update', {
    calendars: [{ id: calId, holidaysMode: 'replace', rawHolidays: [SLUITING] }],
  });
  okData(res);
  assertEq(rejections(res).length, 0, 'geen weigeringen');

  const cal = S().calendars.find((c) => c.id === calId)!;
  assertEq(cal.holidays.map((h) => h.name), ['Bedrijfssluiting'], 'vorstverlet is ECHT verwijderd');
  assertEq(S().calendar.holidays.map((h) => h.name), ['Bedrijfssluiting'], 'projectkalender-cache volgt');
});

test('K6: `holidaysMode: "replace"` met een LEGE lijst wist alle feestdagen', async () => {
  cleanProject([VORST, SLUITING]);
  const calId = S().calendar.id;
  const res = await call('calendar.update', {
    calendars: [{ id: calId, holidaysMode: 'replace', rawHolidays: [] }],
  });
  okData(res);
  assertEq(rejections(res).length, 0, 'lege lijst is in replace-modus juist BETEKENISVOL');
  assertEq(S().calendars.find((c) => c.id === calId)!.holidays.length, 0, 'alle feestdagen weg');
});

test('K6: de standaard (toevoeg-)modus blijft mergen — regressie', async () => {
  cleanProject([VORST]);
  const calId = S().calendar.id;
  const res = await call('calendar.update', { calendars: [{ id: calId, rawHolidays: [SLUITING] }] });
  okData(res);
  const namen = S().calendars.find((c) => c.id === calId)!.holidays.map((h) => h.name).sort();
  assertEq(namen, ['Bedrijfssluiting', 'Vorstverlet'], 'merge-semantiek ongewijzigd');
});

test('K6: de beschrijving BENOEMT de toevoeg-semantiek én de vervang-modus', () => {
  const d = mtool('calendar.update').description;
  assert(/\badd/i.test(d), 'description moet de toevoeg-semantiek benoemen');
  assert(/replace/i.test(d), 'description moet `holidaysMode: replace` benoemen (verwijderen/vervangen)');
});

test('K6: onbruikbare rawHolidays-vorm ⇒ zachte weigering i.p.v. rommel in de store', async () => {
  cleanProject([]);
  const calId = S().calendar.id;
  const res = await call('calendar.update', {
    calendars: [{ id: calId, rawHolidays: [{ name: 'Fout', startDate: '10-06-2026', endDate: '10-06-2026' }] }],
  });
  assertEq(rejections(res).length, 1, 'één weigering voor de niet-ISO datum');
  assertEq(S().calendar.holidays.length, 0, 'niets in de store beland');
});

test('H7: onbekend `country` ⇒ VALIDATION die de geldige verzameling noemt (geen TypeError)', async () => {
  cleanProject([]);
  const calId = S().calendar.id;
  const holidaysBefore = S().calendar.holidays.length;

  const res = await call('calendar.update', { calendars: [{ id: calId, generate: { country: 'XX' } }] });
  expectValidation(res, 'calendar.update: calendars[0].generate.country must be one of [', 'onbekend land');
  assert((res as { error: string }).error.includes('"NL"') && (res as { error: string }).error.includes('"none"'),
    `de fout moet de geldige landcodes noemen (incl. none): ${(res as { error: string }).error}`);
  assertEq(S().calendar.holidays.length, holidaysBefore, 'store onaangeroerd');
});

test('H7: landcode is HOOFDLETTERGEVOELIG — `nl` wordt geweigerd, niet stil gecorrigeerd', async () => {
  cleanProject([]);
  const res = await call('calendar.update', {
    calendars: [{ id: S().calendar.id, generate: { country: 'nl' } }],
  });
  expectValidation(res, 'got "nl"', 'kleine letters worden geweigerd');
});

test('H7: `country: "none"` is een GELDIGE waarde en wist de gegenereerde feestdagen', async () => {
  cleanProject([]);
  const calId = S().calendar.id;
  okData(await call('calendar.update', { calendars: [{ id: calId, generate: { country: 'NL' } }] }));
  assert(S().calendars.find((c) => c.id === calId)!.holidays.length > 0, 'precondition: NL-feestdagen gegenereerd');

  const res = await call('calendar.update', { calendars: [{ id: calId, generate: { country: 'none' } }] });
  okData(res);
  assertEq(rejections(res).length, 0, "'none' is geldig");
  assertEq(S().calendars.find((c) => c.id === calId)!.holidays.length, 0, "country 'none' wist de gegenereerde dagen");
});

test('H7: het schema draagt een enum op `country` en de beschrijving noemt `none`', () => {
  const sch = mtool('calendar.update').params as any;
  const country = sch.properties.calendars.items.properties.generate.properties.country;
  assert(Array.isArray(country.enum), '`country` moet een enum dragen');
  assert(country.enum.includes('none') && country.enum.includes('CH'), `enum onvolledig: ${JSON.stringify(country.enum)}`);
  assert(/none/.test(country.description), '`none` moet gedocumenteerd zijn');
});

test('M7: create zonder generate/rawHolidays MELDT expliciet dat de app-default-feestdagen zijn overgenomen', async () => {
  cleanProject([]);
  const res = await call('calendar.update', {
    calendars: [{ id: 'nieuw-1', create: true, name: 'Lege kalender', workDays: [1, 2, 3, 4, 5] }],
  });
  const data = okData(res);
  const row = data.calendars[0];
  assertEq(row.created, true, 'aangemaakt');
  const cal = S().calendars.find((c) => c.id === row.id)!;
  assertEq(row.holidayCount, cal.holidays.length, 'de rij meldt het aantal feestdagen van de nieuwe kalender');
  if (cal.holidays.length > 0) {
    assertEq(row.holidaysFrom, 'app-default', 'herkomst expliciet benoemd');
    assert(Array.isArray(data.warnings) && data.warnings.some((w: string) => /TOOK OVER|app default|default/i.test(w)),
      `er hoort een waarschuwing over de overgenomen feestdagen te staan: ${JSON.stringify(data.warnings)}`);
  }
});

test('K7: `{name, endDate}` ⇒ endDate wordt ECHT geschreven (was: stil gedropt)', async () => {
  cleanProject([]);
  const res = await call('project.update', { name: 'Nieuwe naam', endDate: '2027-01-01' });
  const data = okData(res);
  assert(data.updated.includes('endDate'), `updated moet endDate bevatten: ${JSON.stringify(data.updated)}`);
  assertEq(S().project.endDate, '2027-01-01', 'endDate staat in de store');
  assertEq(S().project.name, 'Nieuwe naam', 'name staat in de store');
});

test('K7: een ONBEKENDE sleutel wordt bij naam geweigerd, ook naast een geldige sleutel', async () => {
  cleanProject([]);
  const naamVoor = S().project.name;
  const res = await call('project.update', { name: 'Poging', bestaatNiet: 42 });
  expectValidation(res, 'bestaatNiet', 'onbekende sleutel');
  assert((res as any).error.includes('endDate'), 'de fout moet de toegestane sleutels opsommen');
  assertEq(S().project.name, naamVoor, 'niets gemuteerd bij een structurele fout');
});

test('K7: `progressMode` is schrijfbaar (enum) en een foute waarde wordt geweigerd', async () => {
  cleanProject([]);
  okData(await call('project.update', { progressMode: 'PROGRESS_OVERRIDE' }));
  assertEq(S().project.progressMode, 'PROGRESS_OVERRIDE', 'progressMode geschreven');
  assertEq((await readOk('project.get')).project.progressMode, 'PROGRESS_OVERRIDE', 'leeskant spiegelt');

  const bad = await call('project.update', { progressMode: 'SNEL' });
  expectValidation(bad, 'progressMode', 'ongeldige progressMode');
  assertEq(S().project.progressMode, 'PROGRESS_OVERRIDE', 'onveranderd na de weigering');

  okData(await call('project.update', { progressMode: null }));
  assert(S().project.progressMode === undefined, 'null wist de modus terug naar de default');
});

test('K7: `schedulingOptions`/`floatPaths` worden EXPLICIET geweigerd met uitleg (niet stil gedropt)', async () => {
  cleanProject([]);
  const res = await call('project.update', {
    name: 'X', floatPaths: { enabled: true, method: 'FREE_FLOAT', maxPaths: 5 },
  });
  expectValidation(res, 'floatPaths', 'floatPaths');
  assert(/not.*bridge|app|Planning/i.test((res as any).error), 'de fout moet zeggen waar het wél kan');
});

test('K7: een ongeldige endDate-vorm wordt geweigerd; lege string wist hem', async () => {
  cleanProject([]);
  expectValidation(await call('project.update', { endDate: '01-01-2027' }), 'endDate', 'niet-ISO endDate');
  okData(await call('project.update', { endDate: '2027-03-01' }));
  okData(await call('project.update', { endDate: '' }));
  assertEq(S().project.endDate, '', 'lege string wist de einddatum');
});

function overloadedProject(): void {
  cleanProject([]);
  const r = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 1 });
  const a = S().addTask({ name: 'A' });
  const b = S().addTask({ name: 'B' });
  for (const id of [a, b]) {
    const t = S().tasks.find((x) => x.id === id)!;
    S().updateTask(id, { time: { ...t.time, scheduleDuration: 3, scheduleStart: '2026-06-01' } });
    S().assignResource(id, r, 1);
  }
  S().runCPM();
}

test('H8: `dryRun: "true"` (string) ⇒ VALIDATION-fout, NIET stil een echte nivellering', async () => {
  overloadedProject();
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  const res = await call('resource.level', { dryRun: 'true' });
  expectValidation(res, 'dryRun', 'dryRun als string');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen mutatie/undo-stap');
  assert(S().tasks.every((t) => t.levelingDelay === undefined), 'geen enkele levelingDelay gezet');
});

test('H8: `dryRun: 1` ⇒ VALIDATION-fout', async () => {
  overloadedProject();
  expectValidation(await call('resource.level', { dryRun: 1 }), 'dryRun', 'dryRun als getal');
});

test('H8: echte `dryRun: true` blijft werken en muteert niets — regressie', async () => {
  overloadedProject();
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  const data = okData(await call('resource.level', { dryRun: true }));
  assertEq(data.dryRun, true, 'dryRun gemeld');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'preview muteert niet');
});

test('H8: `shiftBaselines: "ja"` ⇒ VALIDATION-fout (zelfde patroon, lagere inzet)', async () => {
  cleanProject([]);
  S().addTask({ name: 'A' });
  const res = await call('project.move', { newStartDate: '2026-07-01', shiftBaselines: 'ja' });
  expectValidation(res, 'shiftBaselines', 'shiftBaselines als string');
  assertEq(S().project.startDate, '2026-06-01', 'niets verschoven');
});

test('move_project: niet-bestaande of vervuilde datum ⇒ VALIDATION, niets verschoven (audit 2026-09-26)', async () => {
  for (const bad of ['2026-02-30', '2026-13-45', '2026-03-01xyz', '2026-03-01T08:00']) {
    cleanProject([]);
    S().addTask({ name: 'A' });
    const res = await call('project.move', { newStartDate: bad });
    expectValidation(res, 'newStartDate', `newStartDate ${bad}`);
    assertEq(S().project.startDate, '2026-06-01', `niets verschoven bij ${bad}`);
  }
});

function neverCalculatedProject(): void {
  const gen = generateBenchmarkProject(30);
  S().applyLoadedProject({ ...gen, timeModel: 'MINUTES-1' }, { filePath: null, recompute: false });
}

test('H9: nooit-berekend document (cpmResult null, niet-stale) ⇒ ensureFreshSchedule REKENT', () => {
  neverCalculatedProject();
  assertEq(S().scheduleStale, false, 'precondition: niet stale (verse payload)');
  assert(S().cpmResult === null, 'precondition: nog nooit gerekend');
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;

  const out = ensureFreshSchedule(appStoreContext);

  assertEq(out.recomputed, true, 'recomputed moet true zijn — er wás geen resultaat');
  assert(S().cpmResult !== null, 'cpmResult is nu gezet');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'runCPM-invariant: geen undo-snapshot');
});

test('H9: `save_baseline` op een nooit-berekend document legt VERSE datums vast (description was onwaar)', async () => {
  neverCalculatedProject();
  const res = await call('baseline.save', { name: 'Nulmeting' });
  const data = okData(res);
  assertEq(data.recomputed, true, 'de tool meldt dat er eerst is herrekend');
  assert(!!data.projectEnd, 'de baseline draagt een echt projecteinde');
  const bl = S().baselines.find((b) => b.id === data.baselineId)!;
  assertEq(bl.projectEnd, S().cpmResult!.projectEnd, 'baseline-einde == verse planning');
});

test('H9: `level_resources` op een nooit-berekend document rekent eerst (before/after zijn zinvol)', async () => {
  neverCalculatedProject();
  const data = okData(await call('resource.level', { dryRun: true }));
  assertEq(data.recomputed, true, 'recomputed gemeld');
  assert(!!data.projectEndBefore, 'projectEndBefore gevuld');
});

test('H9: MCP-versheidspaden voor histogram, leveling en baseline blijven volledig in context B', async () => {
  cleanProject([]);
  S().setProject({ name: 'Versheids-MCP A' });
  S().addTask({ name: 'Alleen A' });
  S().runCPM();
  const aBefore = JSON.stringify(capturePayload(S()));
  const aCpm = S().cpmResult;

  const makeNeverCalculatedB = () => {
    const B = createAppStoreContext();
    B.store.getState().applyLoadedProject(generateBenchmarkProject(30), { filePath: null, recompute: false });
    B.store.getState().setProject({ name: 'Versheids-MCP B' });
    return { B, ctx: makeMcpContext(B) };
  };

  const histogramFixture = makeNeverCalculatedB();
  const histogram = await command('resource.histogram', {}, histogramFixture.ctx);
  assert(histogram.ok && (histogram.data as { recomputed: boolean }).recomputed,
    'histogram hoort de nooit-berekende B-context eerst te herrekenen');
  assert(histogramFixture.B.store.getState().cpmResult !== null, 'histogram hoort B van een cpmResult te voorzien');

  const levelingFixture = makeNeverCalculatedB();
  const leveling = await command('resource.level', { dryRun: true }, levelingFixture.ctx);
  assert(leveling.ok && (leveling.data as { recomputed: boolean }).recomputed,
    'leveling hoort de nooit-berekende B-context eerst te herrekenen');
  assert(levelingFixture.B.store.getState().cpmResult !== null, 'leveling hoort B van een cpmResult te voorzien');

  const baselineFixture = makeNeverCalculatedB();
  const baseline = await command('baseline.save', { name: 'B-nulmeting' }, baselineFixture.ctx);
  assert(baseline.ok && (baseline.data as { recomputed: boolean }).recomputed,
    'save_baseline hoort de nooit-berekende B-context eerst te herrekenen');
  assert(baselineFixture.B.store.getState().baselines.some((item) => item.name === 'B-nulmeting'),
    'de baseline hoort uitsluitend in B te zijn opgeslagen');

  assertEq(JSON.stringify(capturePayload(S())), aBefore,
    'de drie versheidspaden op B mogen A byte-inhoudelijk niet wijzigen');
  assert(S().cpmResult === aCpm, 'de drie B-versheidspaden mogen A niet herrekenen');
});

test('H9: al-berekend + niet-stale ⇒ nog steeds GEEN recompute (referentie identiek) — regressie', () => {
  cleanProject([]);
  S().addTask({ name: 'A' });
  S().runCPM();
  const before = S().cpmResult;
  const out = ensureFreshSchedule(appStoreContext);
  assertEq(out.recomputed, false, 'niet herrekend');
  assert(S().cpmResult === before, 'cpmResult-referentie ongewijzigd');
});

test('H10: `kritiek: "true"` ⇒ VALIDATION-fout (was: de VOLLEDIGE lijst als "kritiek")', async () => {
  neverCalculatedProject();
  S().runCPM();
  expectValidation(await read('task.list', { kritiek: 'true' }), 'kritiek', 'kritiek als string');
});

test('H10: `status: "started"` ⇒ VALIDATION-fout die de toegestane waarden noemt (was: leeg)', async () => {
  const res = await read('task.list', { status: 'started' });
  expectValidation(res, 'status', 'kleine-letter status');
  assert((res as any).error.includes('NOT_STARTED'), 'de fout moet de enum opsommen');
});

test('H10: `van: "01-03-2026"` ⇒ VALIDATION-fout (was: rommel-lexicografie)', async () => {
  expectValidation(await read('task.list', { van: '01-03-2026' }), 'van', 'niet-ISO van');
  expectValidation(await read('task.list', { tot: 'morgen' }), 'tot', 'niet-ISO tot');
});

test('H10: `zonder_relaties: "ja"` ⇒ VALIDATION-fout', async () => {
  expectValidation(await read('task.list', { zonder_relaties: 'ja' }), 'zonder_relaties', 'niet-boolean');
});

test('L1: `limit: 0` / `limit: 5000` ⇒ VALIDATION-fout i.p.v. een stille klem', async () => {
  expectValidation(await read('task.list', { limit: 0 }), 'limit', 'limit 0');
  expectValidation(await read('task.list', { limit: 5000 }), 'limit', 'limit boven de bovengrens');
  expectValidation(await read('task.list', { offset: -1 }), 'offset', 'negatieve offset');
  assert((await readOk('task.list', { limit: 1000, offset: 0 })).tasks.length > 0, 'geldige paginering werkt');
});

test('H10: geldige filters blijven exact werken — regressie', async () => {
  neverCalculatedProject();
  S().runCPM();
  const crit = await readOk('task.list', { kritiek: true, limit: 1000 });
  assert(crit.tasks.every((t: any) => t.crit === true), 'kritiek-filter werkt');
  const st = await readOk('task.list', { status: 'NOT_STARTED', limit: 1000 });
  assert(st.total > 0, 'status-filter werkt');
});

test('H10: histogram `bucket: "day"` ⇒ VALIDATION-fout (was: stil "week")', async () => {
  neverCalculatedProject();
  S().runCPM();
  const res = await read('resource.histogram', { bucket: 'day', resourceIds: [S().resources[0].id] });
  expectValidation(res, 'bucket', 'engelse bucket');
  assert((res as any).error.includes('dag'), 'de fout moet de geldige waarden noemen');
});

test('H10: histogram met een niet-string in `resourceIds` ⇒ VALIDATION-fout (was: stil aggregaat)', async () => {
  neverCalculatedProject();
  S().runCPM();
  expectValidation(await read('resource.histogram', { resourceIds: [123] }), 'resourceIds', 'niet-string id');
});

test('H10: histogram met een ONBEKEND resource-id ⇒ VALIDATION-fout die het id noemt', async () => {
  neverCalculatedProject();
  S().runCPM();
  const res = await read('resource.histogram', { resourceIds: ['bestaat-niet'] });
  expectValidation(res, 'bestaat-niet', 'onbekend resource-id');
});

test('H10: histogram — geldige scope blijft werken, en de validatie draait VÓÓR de recompute', async () => {
  neverCalculatedProject();
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  expectValidation(await read('resource.histogram', { bucket: 'day' }), 'bucket', 'bucket vóór recompute');
  assert(S().cpmResult === null, 'validatie vóór de recompute: er is niets gerekend');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen undo-effect');

  const data = await readOk('resource.histogram', { resourceIds: [S().resources[0].id], bucket: 'dag' });
  assertEq(data.mode, 'detail', 'gescopte call blijft detail leveren');
});

test('H11: onbekend resource-id ⇒ VALIDATION-fout die het id noemt (was: "niets te nivelleren")', async () => {
  overloadedProject();
  const res = await call('resource.level', { resourceIds: ['res-bestaat-niet'], dryRun: true });
  expectValidation(res, 'res-bestaat-niet', 'onbekend resource-id');
});

test('H11: LEGE `resourceIds` ⇒ VALIDATION-fout (selectie zonder inhoud is nooit bedoeld)', async () => {
  overloadedProject();
  expectValidation(await call('resource.level', { resourceIds: [] }), 'resourceIds', 'lege selectie');
});

test('H11: een geldige resourceIds-selectie blijft werken — regressie', async () => {
  overloadedProject();
  const rid = S().resources[0].id;
  const data = okData(await call('resource.level', { resourceIds: [rid], dryRun: true }));
  assertEq(data.dryRun, true, 'preview gedraaid');
});

test('H6: elke overview-rij draagt `id` (== Task.id), zodat mutatietools er direct op kunnen sleutelen', async () => {
  cleanProject([]);
  const a = S().addTask({ name: 'A' });
  const b = S().addTask({ name: 'B' });
  const seq = S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 2 });
  S().runCPM();

  const data = await readOk('document.inspect');
  const ids = data.tasks.map((r: any) => r.id);
  assert(ids.includes(a) && ids.includes(b), `overview mist taak-id's: ${JSON.stringify(ids)}`);

  const aRow = data.tasks.find((r: any) => r.id === a);
  assertEq(aRow.rels.length, 1, 'één uitgaande relatie');
  assert(aRow.rels[0].includes(seq), `relatienotatie moet het seq-id dragen: ${aRow.rels[0]}`);
  assert(aRow.rels[0].includes('FS+2d'), 'de compacte notatie blijft leesbaar');
});

test('H6/L4: de beschrijvingen benoemen de naamdrift lezen↔schrijven', () => {
  const ov = mtool('document.inspect').description;
  assert(/\bid\b/.test(ov), 'overview-description moet de id-velden benoemen');
  const fields = (mtool('task.update').params as any).properties.updates.items.properties.fields;
  assertEq(fields.additionalProperties, false, 'fields kent geen extra sleutels');
  for (const k of ['wbs', 'wbsCode']) assert(!(k in fields.properties), `${k} is geen schrijfveld van update_tasks`);
});

async function batch(calls: CommandCall[]) {
  return await runCommands(calls, makeCtx());
}

test('runCommands: een onbekende `project.update`-sleutel ⇒ niets uitgevoerd, ook de eerste opdracht niet', async () => {
  cleanProject([]);
  const naamVoor = S().project.name;
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;

  const res = await batch([
    { command: 'project.update', params: { name: 'Mag niet blijven staan' } },
    { command: 'project.update', params: { name: 'Tweede', bestaatNiet: 1 } },
  ]);

  assert(!res.ok, 'een parameterfout hoort de run te weigeren');
  assertEq(res.code, 'VALIDATION', 'VALIDATION');
  assert(String(res.error).startsWith('Nothing was run. Command 2:') && String(res.error).includes('bestaatNiet'),
    `de fout moet de onbekende sleutel noemen: ${res.error}`);
  assertEq(S().project.name, naamVoor, 'ook de eerste opdracht is niet uitgevoerd');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen undo-stap');
});

test('runCommands: een lege `rawHolidays` blijft een ZACHTE weigering', async () => {
  cleanProject([VORST]);
  const calId = S().calendar.id;

  const res = await batch([
    { command: 'calendar.update', params: { calendars: [{ id: calId, rawHolidays: [] }] } },
  ]);

  assertEq(res.ok, true, `de run slaagt: ${res.error}`);
  const first = res.results[0];
  const rej = first.ok ? first.itemRejections ?? [] : [];
  assert(rej.some((r) => /empty|replace/i.test(r.reason)),
    `de zachte weigering moet in het resultaat staan: ${JSON.stringify(rej)}`);
  assertEq(S().calendar.holidays.length, 1, 'feestdagen onaangeroerd');
});

test('runCommands: een VERSCHREVEN leesfilter wordt geweigerd', async () => {
  neverCalculatedProject();
  S().runCPM();
  const totaal = S().tasks.length;
  assert(totaal > 1, 'precondition: meer dan één taak');

  const res = await batch([{ command: 'task.list', params: { kritisch: true, limit: 1000 } }]);

  assert(!res.ok, 'een verschreven filter hoort te worden geweigerd');
  assert(String(res.error).includes('kritisch'), `de fout moet de sleutel noemen: ${res.error}`);
  assert(String(res.error).includes('kritiek'), 'de fout moet de toegestane sleutels opsommen');
});

test('leestools: een onbekende sleutel wordt LOS geweigerd, ook op de argumentloze tools', async () => {
  neverCalculatedProject();
  S().runCPM();
  expectValidation(await read('task.list', { kritisch: true }), 'kritisch', 'verschreven filter');
  expectValidation(await read('task.get', { id: 'x' }), 'id', 'get_task met `id` i.p.v. `taskId`');
  expectValidation(await read('resource.list', { type: 'LABOR' }), 'type', 'niet-bestaand list_resources-filter');
  expectValidation(await read('resource.histogram', { van: '2026-06-01', granulariteit: 'dag' }),
    'granulariteit', 'verzonnen histogram-parameter');
  expectValidation(await read('document.inspect', { limit: 10 }), 'limit', 'overview neemt geen argumenten');
  assert((await readOk('document.inspect', {})).tasks.length > 0, 'lege args blijven geldig');
  assert((await readOk('project.get')).statistics.totalTasks > 0, 'geen args blijft geldig');
});

await run();
