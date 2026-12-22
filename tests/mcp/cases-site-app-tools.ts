// `window.__OPDS_APP__` van de platformbouw: dezelfde verzoekafhandeling, dispatcher en tools als de bridge, zonder
// Tauri. Elke test werkt via `installSiteAppTools` op een nepvenster, dus via de route die de platformbouw neerzet
// (review PR #802, vervolg 1): de guards, het documentanker en de bestandstools worden daar getoetst, niet in een
// verse context zonder documentbinding.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkSkillFrontmatter } from '../../scripts/lib/agent-skills-check';
import { useAppStore, test, assert, assertEq, run } from './harness';
import { AGENT_GUIDE_URL, GUIDE_PUBLIC_BASE, guideToolDeps } from '@/commands/guide';
import { getCommand, listCommands } from '@/commands/registry';
import { COMMAND_TOOLS, LIST_TOOL, RUN_TOOL } from '@/services/mcp/commandTools';
import type { WorkCalendar } from '@/types/calendar';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import {
  installSiteAppTools,
  siteAppToolsJson,
  SITE_APP_UNAVAILABLE_COMMANDS,
  SITE_APP_MAX_RESPONSE_CHARS,
  SITE_APP_REAL_ID_JSON_CHARS,
  SITE_APP_REPORT_BASE_CHARS,
  SITE_APP_MAX_ERROR_CHARS,
  SITE_APP_ID_LINK_COMMANDS,
  siteAppStepReserve,
  type SiteAppTools,
} from '@/services/mcp/siteAppTools';

// De gids en de skills komen in de app uit `public/`; hier leest de test ze van schijf (zelfde naad als
// de headless MCP-server, `guideToolDeps.fetchImpl`). De testbundel staat in tests/mcp/.
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
guideToolDeps.fetchImpl = async (url) => ({
  ok: true,
  status: 200,
  text: async () => readFileSync(PUBLIC + url.replace(/^\/+/, ''), 'utf8'),
});

/** Een vers nepvenster met `__OPDS_APP__`, zoals `main.tsx` het in de platformbouw neerzet (eigen sessie). */
function install(): SiteAppTools {
  const target: Parameters<typeof installSiteAppTools>[0] = {};
  installSiteAppTools(target);
  assert(target.__OPDS_APP__, '__OPDS_APP__ ontbreekt');
  return target.__OPDS_APP__!;
}

/** Een leeg nieuw document, met de AI-schakelaars in de beginstand. */
function freshDocument(): void {
  const st = useAppStore.getState();
  st.setUI({ aiPaused: false, aiReadOnly: false, showNewProjectDialog: false });
  st.newDocument();
}

interface Call { command: string; params?: Record<string, unknown> }
interface Ran {
  command: string;
  ok: boolean;
  data?: any;
  envelope?: any;
  itemRejections?: { id: string; reason: string }[];
  readOutputOmitted?: boolean;
  links?: Record<string, any>;
}
interface Answer {
  ok: boolean;
  results: Ran[];
  compacted?: { note: string; shortened: Record<string, { total: number; omitted: number }> };
}

const runAll = (app: SiteAppTools, commands: Call[]) => app.run(RUN_TOOL, { commands }) as Promise<Answer>;
const runOne = (app: SiteAppTools, command: string, params: Record<string, unknown> = {}) => runAll(app, [{ command, params }]);

/** De fout van een aanroep (`message` en `code`), of null als hij slaagde. */
async function failure(app: SiteAppTools, name: string, args?: Record<string, unknown>) {
  try {
    await app.run(name, args);
  } catch (error) {
    return { message: (error as Error).message, code: (error as { code?: unknown }).code };
  }
  return null;
}
const failAll = (app: SiteAppTools, commands: Call[]) => failure(app, RUN_TOOL, { commands });
const failOne = (app: SiteAppTools, command: string, params: Record<string, unknown> = {}) => failAll(app, [{ command, params }]);

const addTask = (name: string) => ({ tasks: [{ tempId: `tmp-${name}`, name, duration: 2 }] });

type Listed = { ok: boolean; commands: { id: string; params?: object }[]; note?: string };

test('tools(), definitions() en mcp-tools.json: de twee tools van de bridge', async () => {
  const app = install();
  assertEq(await app.tools(), [LIST_TOOL, RUN_TOOL], 'de twee tools');
  assertEq(await app.definitions(), COMMAND_TOOLS, 'dezelfde definities als tools/list');
  assertEq(JSON.parse(siteAppToolsJson()), JSON.parse(JSON.stringify(COMMAND_TOOLS)), 'mcp-tools.json = de definities');
});

test('opdrachtenlijst: zonder de bestandsopdrachten; te groot zonder parameters met een notitie, met search volledig', async () => {
  const app = install();
  const all = (await app.run(LIST_TOOL)) as Listed;
  const ids = all.commands.map((c) => c.id);
  assert(ids.includes('task.add') && ids.includes('schedule.criticalPath'), 'de gewone opdrachten staan erin');
  for (const id of SITE_APP_UNAVAILABLE_COMMANDS) assert(!ids.includes(id), `${id} hoort er niet bij`);
  assertEq(ids, listCommands().map((c) => c.id).filter((id) => !SITE_APP_UNAVAILABLE_COMMANDS.has(id)), 'alle andere opdrachten');
  assert(JSON.stringify(all).length <= SITE_APP_MAX_RESPONSE_CHARS, 'de lijst past');
  assert(typeof all.note === 'string' && all.note.includes('`search`'), `de notitie wijst naar search: ${all.note}`);
  assert(all.commands.every((c) => c.params === undefined), 'de ingekorte lijst laat de parameters weg');
  const one = (await app.run(LIST_TOOL, { search: 'task.add' })) as Listed;
  assertEq(one.note, undefined, 'een kleine lijst zonder notitie');
  assertEq(one.commands.find((c) => c.id === 'task.add')?.params, getCommand('task.add')!.params, 'met search staan de parameters erbij');
  const files = (await app.run(LIST_TOOL, { search: 'file' })) as Listed;
  assert(files.commands.every((c) => !SITE_APP_UNAVAILABLE_COMMANDS.has(c.id)), 'ook gezocht geen bestandsopdrachten');
});

test('run(): taken met relaties in één run (tempIds over opdrachten), en het kritieke pad klopt', async () => {
  freshDocument();
  const app = install();
  const ran = await runAll(app, [
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-a', name: 'Fundering', duration: 5 }, { tempId: 'tmp-b', name: 'Metselwerk', duration: 10 }] } },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: 'tmp-a', successorId: 'tmp-b', type: 'FS' }] } },
  ]);
  assertEq(ran.ok, true, 'run');
  assertEq(useAppStore.getState().sequences.length, 1, 'relaties');
  const path = await runOne(app, 'schedule.criticalPath');
  assertEq(path.results[0].data.criticalTasks.map((t: { name: string }) => t.name), ['Fundering', 'Metselwerk'], 'kritiek pad');
});

test('run(): de schemapoort geldt ook hier, en een onbekende opdracht noemt de bestaande', async () => {
  freshDocument();
  const fail = await failOne(install(), 'task.add', { tasks: [{ tempId: 'zonder-prefix', name: 'x' }] });
  assert(fail?.message.startsWith('VALIDATION: '), `verwacht VALIDATION, kreeg: ${fail?.message}`);
  assertEq(fail?.code, 'VALIDATION', 'code los op de fout');
  const unknown = await failOne(install(), 'task.bestaatNiet');
  assertEq(unknown?.code, 'VALIDATION', 'onbekende opdracht');
  assert(unknown!.message.includes('Unknown command task.bestaatNiet') && unknown!.message.includes('task.add'), `noemt de bestaande: ${unknown?.message}`);
});

test('run(): een JSON-RPC-fout houdt de code van de dispatcher', async () => {
  const fail = await failure(install(), 'planner_bestaat_niet');
  assertEq(fail?.message, `JSONRPC_-32602: Unknown tool: planner_bestaat_niet. Open Planner Studio has two tools: ${LIST_TOOL} and ${RUN_TOOL}.`, 'melding met code');
  assertEq(fail?.code, 'JSONRPC_-32602', 'code los op de fout');
});

test('run(): PAUSED, READ_ONLY en DIALOG_OPEN weigeren een wijziging', async () => {
  const cases: [string, Record<string, boolean>][] = [
    ['PAUSED', { aiPaused: true }],
    ['READ_ONLY', { aiReadOnly: true }],
    ['DIALOG_OPEN', { showNewProjectDialog: true }],
  ];
  for (const [code, ui] of cases) {
    freshDocument();
    const app = install();
    useAppStore.getState().setUI(ui);
    const fail = await failOne(app, 'task.add', addTask('geweigerd'));
    assert(fail?.message.startsWith(`${code}: `), `${code}: verwacht ${code}, kreeg: ${fail?.message ?? 'geen fout'}`);
    assertEq(fail?.code, code, `${code}: code los op de fout`);
    assertEq(useAppStore.getState().tasks.length, 0, `${code}: er is niets toegevoegd`);
    useAppStore.getState().setUI({ aiPaused: false, aiReadOnly: false, showNewProjectDialog: false });
    assertEq((await runOne(app, 'task.add', addTask('daarna'))).ok, true, `${code}: daarna weer toegestaan`);
  }
});

test('run(): het documentanker blijft tussen aanroepen; een wissel door de gebruiker geeft DOC_DRIFT (review PR #802)', async () => {
  freshDocument();
  const app = install();
  const docA = useAppStore.getState().activeDocumentId;
  assertEq((await runOne(app, 'task.add', addTask('in-A'))).ok, true, 'taak in A');

  useAppStore.getState().newDocument();
  const docB = useAppStore.getState().activeDocumentId;
  assert(docA !== docB, 'voorwaarde: B is actief');
  const fail = await failOne(app, 'task.add', addTask('in-B'));
  assert(fail?.message.startsWith('DOC_DRIFT: '), `verwacht DOC_DRIFT, kreeg: ${fail?.message ?? 'geen fout'}`);
  assertEq(useAppStore.getState().tasks.length, 0, 'B blijft leeg');

  await runOne(app, 'task.list');
  assert((await failOne(app, 'task.add', addTask('nog-in-B')))?.message.startsWith('DOC_DRIFT: '), 'nog steeds DOC_DRIFT');
  assertEq((await runOne(app, 'document.switch', { documentId: docB })).ok, true, 'expliciet B kiezen');
  assertEq((await runOne(app, 'task.add', addTask('na-keuze'))).ok, true, 'daarna in B');
  assertEq(useAppStore.getState().tasks.map((t) => t.name), ['na-keuze'], 'alleen de taak na de keuze staat in B');
});

test('run(): de bestandsopdrachten geven niet_in_browser, alleen en na een wijziging in dezelfde run', async () => {
  freshDocument();
  const app = install();
  const paramsFor: Record<string, Record<string, unknown>> = {
    'file.export': { path: '/tmp/x.ifc' },
    'file.open': { path: '/tmp/x.xml' },
    'file.save': {},
    'file.saveAs': {},
  };
  assertEq([...SITE_APP_UNAVAILABLE_COMMANDS].sort(), Object.keys(paramsFor).sort(), 'de vier bestandsopdrachten');
  for (const [command, params] of Object.entries(paramsFor)) {
    const alone = await failOne(app, command, params);
    assert(alone?.message.startsWith(`niet_in_browser: ${command}`), `${command} alleen: kreeg ${alone?.message ?? 'geen fout'}`);
    assertEq(alone?.code, 'niet_in_browser', `${command} alleen: code`);
    const after = await failAll(app, [{ command: 'task.add', params: addTask('voor') }, { command, params }]);
    assert(after?.message.startsWith(`niet_in_browser: ${command}`), `${command} na een wijziging: kreeg ${after?.message ?? 'geen fout'}`);
    assertEq(useAppStore.getState().tasks.length, 0, `${command} na een wijziging: de run draaide niet`);
  }
});

/** Een keten van `n` taken (alles kritiek), via de site-interface zelf. Geeft de taak-id's in volgorde. */
async function chain(app: SiteAppTools, n: number): Promise<string[]> {
  const tasks = Array.from({ length: n }, (_, i) => ({
    tempId: `tmp-k${i}`,
    name: `Taak ${i} met een lange naam zodat het antwoord flink groeit`,
    duration: 1,
  }));
  for (let i = 0; i < tasks.length; i += 300) {
    assertEq((await runOne(app, 'task.add', { tasks: tasks.slice(i, i + 300) })).ok, true, 'taken toegevoegd');
  }
  const ids = useAppStore.getState().tasks.map((t) => t.id);
  for (let i = 0; i < ids.length - 1; i += 100) {
    const dependencies = [];
    for (let j = i; j < Math.min(i + 100, ids.length - 1); j++) {
      dependencies.push({ predecessorId: ids[j], successorId: ids[j + 1], type: 'FS' });
    }
    assertEq((await runOne(app, 'dependency.add', { dependencies })).ok, true, 'relaties');
  }
  return ids;
}

const linkOf = (ran: Ran | undefined, field: 'created' | 'calendars'): any =>
  ran?.links?.[field] ?? ran?.data?.[field] ?? (field === 'created' ? {} : []);

/** Past dit antwoord binnen de grens van het sitecontract? */
const fits = (value: unknown) => JSON.stringify(value).length <= SITE_APP_MAX_RESPONSE_CHARS;

test('te_groot: een gepagineerde leesopdracht noemt limit/offset en haar filters; een kleine pagina mag', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const fail = await failOne(app, 'task.list', { limit: 1000 });
  assertEq(fail?.code, 'te_groot', `code, kreeg: ${fail?.message ?? 'geen fout'}`);
  assert(fail!.message.includes(`limit ${SITE_APP_MAX_RESPONSE_CHARS}`), 'noemt de grens');
  assert(fail!.message.includes('`limit` and `offset`') && fail!.message.includes('`kritiek`'), 'noemt hoe je filtert');
  assert(fits(await runOne(app, 'task.list', { limit: 10 })), 'een kleine pagina past');
});

test('te_groot: het kritieke pad bij 200 taken, en de pagina\'s die het noemt passen en zijn samen compleet', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const fail = await failOne(app, 'schedule.criticalPath');
  assertEq(fail?.code, 'te_groot', `code, kreeg: ${fail?.message ?? 'geen fout'}`);
  assert(fail!.message.includes('`limit` and `offset`'), `noemt de uitweg: ${fail!.message}`);
  let offset: number | null = 0;
  let count = 0;
  let relations = 0;
  while (offset !== null) {
    const page = await runOne(app, 'schedule.criticalPath', { limit: 50, offset });
    const data = page.results[0].data as { criticalTasks: unknown[]; drivingRelations: unknown[]; total: number; next_offset: number | null };
    assert(fits(page), 'elke pagina past');
    assertEq(data.total, 200, 'total');
    count += data.criticalTasks.length;
    relations += data.drivingRelations.length;
    offset = data.next_offset;
  }
  assertEq(count, 200, 'alle kritieke taken over de pagina\'s');
  assertEq(relations, 199, 'elke sturende relatie één keer');
});

test('te_groot: het overzicht verwijst naar task.list', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const fail = await failOne(app, 'document.inspect');
  assertEq(fail?.code, 'te_groot', `code, kreeg: ${fail?.message ?? 'geen fout'}`);
  assert(fail!.message.includes('task.list'), `noemt de uitweg: ${fail!.message}`);
  assert(fits(await runOne(app, 'task.list', { limit: 50 })), 'de uitweg past');
});

test('de gids past, ook met de standaardwaarde van part; een te grote gids geeft te_groot met de uitweg', async () => {
  for (const part of [undefined, 'goed-plannen', 'progress-update', 'guide', 'skill']) {
    const res = await runOne(install(), 'guide.get', part ? { part } : {});
    assertEq(res.results[0].data.missing, undefined, `part ${part ?? '(standaard)'}: alles geladen`);
    assert(fits(res), `part ${part ?? '(standaard)'} past (${JSON.stringify(res).length} tekens)`);
  }
  const real = guideToolDeps.fetchImpl;
  const tooBig = (match: string) => async (url: string) =>
    url.includes(match)
      ? { ok: true, status: 200, text: async () => '# Big\n\n' + 'x'.repeat(40_000) }
      : real!(url);
  try {
    guideToolDeps.fetchImpl = tooBig('agent/planning-guide');
    const fail = await failOne(install(), 'guide.get');
    assertEq(fail?.code, 'te_groot', `code, kreeg: ${fail?.message ?? 'geen fout'}`);
    assert(fail!.message.includes('part: "progress-update"'), `noemt de voortgangsskill: ${fail!.message}`);
    assert(fail!.message.includes(AGENT_GUIDE_URL), `noemt de publieke gids: ${fail!.message}`);
    const progress = await runOne(install(), 'guide.get', { part: 'progress-update' });
    assert(progress.ok && fits(progress), 'part progress-update past ook met een te grote gids');
    assert(existsSync(PUBLIC + AGENT_GUIDE_URL.slice(GUIDE_PUBLIC_BASE.length + 1)), 'de publieke URL hoort bij public/');
    guideToolDeps.fetchImpl = tooBig('skills/progress-update');
    const failSkills = await failOne(install(), 'guide.get', { part: 'skill' });
    assertEq(failSkills?.code, 'te_groot', `code bij skill, kreeg: ${failSkills?.message ?? 'geen fout'}`);
    assert(failSkills!.message.includes('part: "guide"'), `noemt de gids voor het opbouwen: ${failSkills!.message}`);
    const progressUrl = `${GUIDE_PUBLIC_BASE}/skills/progress-update/SKILL.md`;
    const failProgress = await failOne(install(), 'guide.get', { part: 'progress-update' });
    assertEq(failProgress?.code, 'te_groot', `code bij progress-update, kreeg: ${failProgress?.message ?? 'geen fout'}`);
    for (const failed of [failSkills!, failProgress!]) {
      assert(failed.message.includes(progressUrl), `noemt de publieke voortgangsskill: ${failed.message}`);
    }
    const progressSource = readFileSync(PUBLIC + progressUrl.slice(GUIDE_PUBLIC_BASE.length + 1), 'utf8');
    assertEq(checkSkillFrontmatter(progressSource, 'progress-update', 'publieke voortgangsskill'), [], 'de uitweg levert de voortgangsskill, niet de opbouwgids');
    const build = await runOne(install(), 'guide.get', { part: 'guide' });
    assert(build.ok && fits(build) && (build.results[0].data.guide?.length ?? 0) > 1000, 'part guide past en levert de gids');
  } finally {
    guideToolDeps.fetchImpl = real;
  }
});

test('run met grote leesopdrachten: geslaagd, ingekort, met hoe je de uitvoer volledig opvraagt', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const res = await runAll(app, [{ command: 'task.list', params: { limit: 200 } }, { command: 'project.get' }]);
  assertEq(res.ok, true, 'geslaagd');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assert(res.compacted?.note.includes('shortened'), 'meldt dat het ingekort is');
  assertEq(res.results.map((r) => [r.command, r.ok, r.data, r.readOutputOmitted]),
    [['task.list', true, undefined, true], ['project.get', true, undefined, true]], 'de leesuitvoer is weg, met een vlag');
  assert(res.compacted!.note.includes('run such a command on its own'), 'zegt hoe je hem volledig opvraagt');
});

test('run met een wijziging en een grote leesopdracht: de wijziging blijft geslaagd, nooit achteraf een fout', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const before = useAppStore.getState().tasks.length;
  const res = await runAll(app, [{ command: 'task.add', params: addTask('extra') }, { command: 'task.list', params: { limit: 1000 } }]);
  assertEq(res.ok, true, 'de run is geslaagd');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(useAppStore.getState().tasks.length, before + 1, 'de wijziging is uitgevoerd');
  assertEq(res.results.map((r) => r.ok), [true, true], 'elke opdracht geslaagd');
  assert(typeof linkOf(res.results[0], 'created')['tmp-extra'] === 'string', 'de created-map van de wijziging blijft');
  assertEq(res.results[1].readOutputOmitted, true, 'de leesuitvoer is weg');
});

/** Uurtaken van 80 h met een toewijzing en een bewaard restwerk van 320 h (zoals na een XER-import), zoals in
 *  cases-restwerk-duurwijziging.ts. Een duurwijziging rekent dat restwerk opnieuw uit en de envelop noemt elke
 *  correctie (`remainingWorkRecomputed`). */
function hourTasksWithRemainingWork(n: number): string[] {
  const S = () => useAppStore.getState();
  freshDocument();
  const band = [{ start: 480, end: 960 }];
  S().setProject({ startDate: '2024-01-09' });
  S().setCalendar({
    ...S().calendar, hoursPerDay: 8, workStartHour: 8, workEndHour: 16,
    workTime: { byWeekday: { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] } },
  } as WorkCalendar);
  const resourceId = S().addResource({ name: 'Design Engineer', type: 'LABOR', description: '', maxUnits: 1 });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = S().addTask({
      name: `E-${1000 + i} met een gewone naam`,
      time: { ...createDefaultTaskTime('2024-01-09T08:00', 10, 'hours'), durationUnit: 'hours', durationMinutes: 80 * 60 },
    });
    S().assignResource(t, resourceId, 1);
    useAppStore.setState((st) => {
      st.tasks.find((x) => x.id === t)!.time.remainingMinutes = 80 * 60;
      st.assignments.find((a) => a.taskId === t)!.remainingWorkMinutes = 320 * 60;
    });
    ids.push(t);
  }
  S().runCPM();
  return ids;
}

test('compact rapport: 230 restwerkcorrecties in één task.update blijven binnen de grens, de eerste volledig', async () => {
  const ids = hourTasksWithRemainingWork(230);
  const app = install();
  const res = await runOne(app, 'task.update', {
    updates: ids.map((id) => ({ id, fields: { duration: 72, durationUnit: 'hours' } })),
  });
  assertEq(res.ok, true, 'geslaagd');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(useAppStore.getState().assignments.filter((a) => a.remainingWorkMinutes === 72 * 60).length, 230, 'alle 230 uitgevoerd');
  const kept = (res.results[0].envelope?.remainingWorkRecomputed ?? []) as { beforeHours: number; afterHours: number }[];
  assert(kept.length > 0, 'de eerste correcties die passen staan erbij');
  assert(kept.every((c) => c.beforeHours === 320 && c.afterHours === 72), 'elke getoonde correctie is volledig');
  assertEq(res.compacted?.shortened['results[0].envelope.remainingWorkRecomputed'], { total: 230, omitted: 230 - kept.length }, 'totaal en aantal weggelaten');
});

test('compact rapport: 40 onbekende lange ids blijven binnen de grens, met het aantal weigeringen', async () => {
  freshDocument();
  const app = install();
  await runOne(app, 'task.add', addTask('bestaat'));
  const res = await runOne(app, 'task.update', {
    updates: Array.from({ length: 40 }, (_, i) => ({ id: `onbekend-${i}-${'x'.repeat(1000)}`, fields: { name: 'n' } })),
  });
  assertEq(res.ok, true, 'geslaagd (zachte weigeringen)');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assert(res.compacted, 'compact rapport');
  const rejections = res.results[0].itemRejections ?? [];
  assert(rejections.length > 0, 'de eerste weigeringen die passen staan erbij');
  assertEq(res.compacted?.shortened['results[0].itemRejections'], { total: 40, omitted: 40 - rejections.length }, 'totaal en aantal weggelaten');
  assert(rejections.every((r) => r.id.length > 1000), 'elke getoonde weigering is volledig');
});

test('compact rapport: 300 taken in één task.add houden de volledige created-map binnen de grens', async () => {
  freshDocument();
  const app = install();
  const tasks = Array.from({ length: 300 }, (_, i) => ({ tempId: `tmp-t${i}`, name: `Taak ${i} met een lange naam zodat het antwoord flink groeit`, duration: 1 }));
  const res = await runOne(app, 'task.add', { tasks });
  assertEq(res.ok, true, 'geslaagd');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assert(res.compacted, 'het antwoord is compact');
  const created = linkOf(res.results[0], 'created') as Record<string, string>;
  assertEq(Object.keys(created).length, 300, 'de hele created-map');
  const names = new Map(useAppStore.getState().tasks.map((t) => [t.id, t.name]));
  for (let i = 0; i < 300; i++) assertEq(names.get(created[`tmp-t${i}`]), tasks[i].name, `tmp-t${i} wijst naar de juiste taak`);
  for (const id of Object.values(created)) {
    assert(JSON.stringify(id).length <= SITE_APP_REAL_ID_JSON_CHARS, `id ${id} langer dan ${SITE_APP_REAL_ID_JSON_CHARS} in JSON`);
  }
});

test('compact rapport: te veel nieuwe ids worden vóór uitvoering geweigerd, met het maximum, en dat maximum past', async () => {
  freshDocument();
  const app = install();
  const many = (prefix: string, n: number) => ({
    tasks: Array.from({ length: n }, (_, i) => ({ tempId: `tmp-${prefix}${i}`, name: `${prefix} ${i}`, duration: 1 })),
  });
  const four = await failAll(app, ['a', 'b', 'c', 'd'].map((prefix) => ({ command: 'task.add', params: many(prefix, 250) })));
  assertEq(four?.code, 'te_groot', `run van 4 × 250: kreeg ${four?.message ?? 'geen fout'}`);
  assert(four!.message.includes('Nothing was changed'), 'zegt dat er niets veranderde');
  assertEq(useAppStore.getState().tasks.length, 0, 'de run draaide niet');
  const max = Number(/at most (\d+) new items/.exec(four!.message)?.[1]);
  assert(max >= 300, `maximum ${max} laat 300 toe`);
  const half = Math.floor(max / 2);
  const ok = await runAll(app, [{ command: 'task.add', params: many('a', half) }, { command: 'task.add', params: many('b', max - half) }]);
  assertEq(ok.ok, true, 'het maximum is uitgevoerd');
  assert(fits(ok), `het maximum past (${JSON.stringify(ok).length} tekens)`);
  assertEq(ok.results.map((r) => Object.keys(linkOf(r, 'created')).length), [half, max - half], 'beide created-maps volledig');
  const big = await failOne(app, 'task.add', many('c', 1000));
  assertEq(big?.code, 'te_groot', 'alleen 1000: geweigerd');
  const directMax = Number(/at most (\d+) new items/.exec(big!.message)?.[1]);
  assert(directMax >= max, `maximum voor één opdracht ${directMax} ≥ maximum over twee ${max}`);
  const atMax = await runOne(app, 'task.add', many('c', directMax));
  assert(fits(atMax), `het maximum voor één opdracht past (${JSON.stringify(atMax).length} tekens)`);
  assertEq(Object.keys(linkOf(atMax.results[0], 'created')).length, directMax, 'de volledige map');
});

test('compact rapport: de vaste ruimte past binnen de reserve van de echte aanroep (100 opdrachten, en één opdracht)', async () => {
  freshDocument();
  const app = install();
  await chain(app, 2);
  const command = 'task.update';
  const res = await runAll(app, Array.from({ length: 100 }, (_, i) => ({
    command, params: { updates: [{ id: `onbekend-${i}-${'x'.repeat(200)}`, fields: { name: 'n' } }] },
  })));
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'compact rapport');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(res.results.length, 100, 'een regel per opdracht');
  const reserve = SITE_APP_REPORT_BASE_CHARS + 100 * siteAppStepReserve(command);
  const bare = res.results.map(({ command: c, ok, envelope }) => ({ command: c, ok, ...(envelope ? { envelope } : {}) }));
  const fixed = JSON.stringify({ compacted: res.compacted, ok: res.ok, results: bare }).length;
  assert(fixed <= reserve, `vaste ruimte ${fixed} > reserve ${reserve}`);

  const single = await runOne(app, 'task.add', {
    tasks: Array.from({ length: 300 }, (_, i) => ({ tempId: `tmp-s${i}`, name: `Taak ${i} met een lange naam zodat het antwoord flink groeit`, duration: 1 })),
  });
  assert(single.compacted, 'compact rapport');
  const [first] = single.results;
  const singleFixed = JSON.stringify({
    compacted: single.compacted, ok: single.ok,
    results: [{ command: first.command, ok: first.ok, envelope: first.envelope, data: { projectEnd: '2026-01-01T00:00' } }],
  }).length;
  assert(singleFixed <= SITE_APP_REPORT_BASE_CHARS, `vaste ruimte ${singleFixed} > ${SITE_APP_REPORT_BASE_CHARS}`);
});

test('voorcontrole: de reserve hoort bij de echte aanroep; 123 taken met tempIds van 114 tekens passen (review ronde 3)', async () => {
  freshDocument();
  const app = install();
  const tasks = Array.from({ length: 123 }, (_, i) => ({ tempId: `tmp-${String(i).padStart(3, '0')}-${'x'.repeat(106)}`, name: `T${i}`, duration: 1 }));
  assertEq(tasks[0].tempId.length, 114, 'tempId van 114 tekens');
  const res = await runOne(app, 'task.add', { tasks });
  assertEq(res.ok, true, 'niet vooraf geweigerd');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(Object.keys(linkOf(res.results[0], 'created')).length, 123, 'alle 123 koppelingen');
});

const newCalendar = (label: string) => ({ id: label, create: true, name: 'Ploegendienst' });

test('koppelingen: kalenders houden {requestedId, id} in een run met een grote leesopdracht (review ronde 3)', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const res = await runAll(app, [
    { command: 'calendar.update', params: { calendars: [newCalendar('gevraagde-a'), newCalendar('gevraagde-b')] } },
    { command: 'task.list', params: { limit: 200 } },
  ]);
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'compact rapport');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  const links = (res.results[0].links?.calendars ?? []) as { requestedId: string; id: string }[];
  assertEq(links.map((l) => l.requestedId), ['gevraagde-a', 'gevraagde-b'], 'beide labels');
  const calendarIds = new Set(useAppStore.getState().calendars.map((c) => c.id));
  assert(links.every((l) => calendarIds.has(l.id)) && links[0].id !== links[1].id, 'twee verschillende echte kalenders');
});

test('koppelingen: veel nieuwe kalenders in één aanroep houden alle koppelingen, en te veel wordt vooraf geweigerd', async () => {
  freshDocument();
  const app = install();
  const before = useAppStore.getState().calendars.length;
  const res = await runOne(app, 'calendar.update', {
    calendars: Array.from({ length: 200 }, (_, i) => newCalendar(`kal-${i}`)),
  });
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'compact rapport');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq((res.results[0].links?.calendars ?? []).map((l: { requestedId: string }) => l.requestedId), Array.from({ length: 200 }, (_, i) => `kal-${i}`), 'alle 200 koppelingen');
  assertEq(useAppStore.getState().calendars.length, before + 200, '200 kalenders aangemaakt');

  const tooMany = await failOne(app, 'calendar.update', {
    calendars: Array.from({ length: 300 }, (_, i) => newCalendar(`kalender-met-een-lang-label-${i}-${'y'.repeat(40)}`)),
  });
  assertEq(tooMany?.code, 'te_groot', `kreeg ${tooMany?.message ?? 'geen fout'}`);
  assert(tooMany!.message.includes('Nothing was changed'), 'niets veranderd');
  assertEq(useAppStore.getState().calendars.length, before + 200, 'geen kalender bij');
});

test('foutpad: een CYCLE na een aanmaak, bij 1300 taken, blijft binnen de grens, met code, wat er al gebeurde en de koppeling', async () => {
  freshDocument();
  const app = install();
  const ids = await chain(app, 1300);
  const fail = await failAll(app, [
    { command: 'task.add', params: addTask('voor-de-kring') },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: ids[1299], successorId: ids[0], type: 'FS' }] } },
  ]);
  assertEq(fail?.code, 'CYCLE', `code, kreeg ${fail?.message.slice(0, 200) ?? 'geen fout'}`);
  assert(fail!.message.length <= SITE_APP_MAX_ERROR_CHARS, `melding past (${fail!.message.length} tekens)`);
  assert(fail!.message.includes('items in total'), 'de kring is samengevat met een aantal');
  assert(fail!.message.includes('Command 2 of 2 (dependency.add) failed'), 'noemt de opdracht die faalde');
  assert(fail!.message.includes('The one before it was carried out.'), 'zegt dat de opdracht ervoor is uitgevoerd');
  const made = useAppStore.getState().tasks.find((t) => t.name === 'voor-de-kring');
  assert(made, 'de taak van de eerste opdracht blijft staan');
  assert(fail!.message.includes(`Created before the failure: [{"command":"task.add","created":{"tmp-voor-de-kring":"${made!.id}"}}]`),
    `de koppeling van wat al gemaakt is: ${fail!.message.slice(-300)}`);
  assertEq(useAppStore.getState().sequences.length, 1299, 'alle 1299 relaties blijven, de kring kwam er niet bij');
});

/** Een bestaande taak met een toewijzing, en een bestaande mijlpaal. Geeft hun id's. */
async function phaseSetup(app: SiteAppTools): Promise<{ withAssignment: string; milestone: string; resource: string }> {
  const S = () => useAppStore.getState();
  await runOne(app, 'task.add', {
    tasks: [{ tempId: 'tmp-bestaand', name: 'Bestaand werk', duration: 5 }, { tempId: 'tmp-mijlpaal', name: 'Mijlpaal', isMilestone: true }],
  });
  const withAssignment = S().tasks.find((t) => t.name === 'Bestaand werk')!.id;
  const milestone = S().tasks.find((t) => t.name === 'Mijlpaal')!.id;
  const res = await runOne(app, 'resource.edit', { actions: [{ action: 'create', tempId: 'tmp-ploeg', name: 'Ploeg', type: 'LABOR', maxUnits: 2 }] });
  const resource = res.results[0].data.created['tmp-ploeg'] as string;
  await runOne(app, 'assignment.edit', { actions: [{ action: 'add', taskId: withAssignment, resourceId: resource, unitsPerDay: 1 }] });
  return { withAssignment, milestone, resource };
}

function tenCommandRun(n: number, parents: { withAssignment: string; milestone: string; resource: string }, readLimit = 50): Call[] {
  const tasks = Array.from({ length: n }, (_, i) => ({
    tempId: `tmp-n${i}`,
    name: `Nieuwe taak ${i}`,
    duration: 2,
    ...(i === 0 ? { parentId: parents.withAssignment } : i === 1 ? { parentId: parents.milestone } : {}),
  }));
  const chainDeps = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => ({
    predecessorId: `tmp-n${from + k}`, successorId: `tmp-n${from + k + 1}`, type: 'FS',
  }));
  const half = Math.floor(n / 2);
  return [
    { command: 'task.add', params: { tasks } },
    { command: 'dependency.add', params: { dependencies: chainDeps(2, half) } },
    { command: 'dependency.add', params: { dependencies: chainDeps(half, n - 1) } },
    { command: 'assignment.edit', params: { actions: [{ action: 'add', taskId: 'tmp-n2', resourceId: parents.resource, unitsPerDay: 1 }] } },
    { command: 'assignment.edit', params: { actions: [{ action: 'add', taskId: 'tmp-n3', resourceId: parents.resource, unitsPerDay: 1 }] } },
    { command: 'task.update', params: { updates: [{ id: 'tmp-n4', fields: { duration: 3 } }] } },
    { command: 'task.update', params: { updates: [{ id: 'tmp-n5', fields: { name: 'Hernoemd' } }] } },
    { command: 'task.update', params: { updates: [{ id: 'tmp-n6', fields: { duration: 4 } }] } },
    { command: 'schedule.criticalPath', params: {} },
    { command: 'task.list', params: { limit: readLimit } },
  ];
}

type PhaseReport = { phaseId: string; phaseName: string; milestoneCleared: boolean; assignmentsMovedTo?: { taskId: string; resourceIds: string[] } };

function assertPhaseTransitions(list: PhaseReport[] | undefined, parents: { withAssignment: string; milestone: string; resource: string }, label: string) {
  const S = () => useAppStore.getState();
  const byPhase = new Map((list ?? []).map((t) => [t.phaseId, t]));
  const moved = byPhase.get(parents.withAssignment);
  assert(moved, `${label}: de overgang van de taak met toewijzing ontbreekt`);
  const target = S().tasks.find((t) => t.name === 'Nieuwe taak 0')!.id;
  assertEq(moved!.assignmentsMovedTo?.taskId, target, `${label}: doel van de verplaatsing`);
  assertEq(moved!.assignmentsMovedTo?.resourceIds, [parents.resource], `${label}: aantal en welke toewijzingen`);
  assertEq(moved!.milestoneCleared, false, `${label}: geen mijlpaal`);
  assertEq(byPhase.get(parents.milestone)?.milestoneCleared, true, `${label}: de mijlpaalvlag van de mijlpaal`);
}

for (const n of [20, 40]) {
  test(`faseovergang: een gewone run van tien opdrachten met ${n} taken past volledig en meldt de overgangen (review ronde 4)`, async () => {
    freshDocument();
    const app = install();
    const parents = await phaseSetup(app);
    const res = await runAll(app, tenCommandRun(n, parents));
    assertEq(res.ok, true, 'geslaagd');
    assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
    assertEq(res.compacted, undefined, 'niet ingekort');
    assert(res.results.every((r) => r.ok), 'alle opdrachten uitgevoerd');
    assertPhaseTransitions(res.results[0].data?.phaseTransitions, parents, `${n} taken`);
  });
}

test('faseovergang: ook een ingekort antwoord houdt fase, doel, toewijzingen en mijlpaalvlag', async () => {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const parents = await phaseSetup(app);
  const res = await runAll(app, tenCommandRun(20, parents, 200));
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'ingekort');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(Object.keys(linkOf(res.results[0], 'created')).length, 20, 'de created-map blijft');
  assertPhaseTransitions(res.results[0].data?.phaseTransitions, parents, 'ingekort');
});

const LINK_CASES: {
  command: string;
  params: (labels: string[]) => Record<string, unknown>;
  links: (ran: Ran) => [string, string][];
  nameOf: (id: string) => string | undefined;
}[] = [
  {
    command: 'task.add',
    params: (labels) => ({ tasks: labels.map((l) => ({ tempId: l, name: `naam ${l}`, duration: 1 })) }),
    links: (ran) => Object.entries(linkOf(ran, 'created')) as [string, string][],
    nameOf: (id) => useAppStore.getState().tasks.find((t) => t.id === id)?.name,
  },
  {
    command: 'resource.edit',
    params: (labels) => ({ actions: labels.map((l) => ({ action: 'create', tempId: l, name: `naam ${l}`, type: 'LABOR', maxUnits: 1 })) }),
    links: (ran) => Object.entries(linkOf(ran, 'created')) as [string, string][],
    nameOf: (id) => useAppStore.getState().resources.find((r) => r.id === id)?.name,
  },
  {
    command: 'calendar.update',
    params: (labels) => ({ calendars: labels.map((l) => ({ id: l, create: true, name: `naam ${l}` })) }),
    links: (ran) => (linkOf(ran, 'calendars') as { requestedId: string; id: string; created?: boolean }[])
      .filter((c) => c.requestedId !== undefined).map((c) => [c.requestedId, c.id]),
    nameOf: (id) => useAppStore.getState().calendars.find((c) => c.id === id)?.name,
  },
];

test('koppelingen per aanmaakopdracht: echte invoer en bewaarde uitvoer, alleen en naast een leesopdracht, ingekort', async () => {
  assertEq(LINK_CASES.map((c) => c.command).sort(), Object.keys(SITE_APP_ID_LINK_COMMANDS).sort(), 'een geval per opdracht in SITE_APP_ID_LINK_COMMANDS');
  for (const c of LINK_CASES) {
    freshDocument();
    let app = install();
    const many = Array.from({ length: 300 }, (_, i) => `tmp-l${i}`);
    const alone = await runOne(app, c.command, c.params(many));
    assert(alone.compacted, `${c.command} alleen: ingekort`);
    assert(fits(alone), `${c.command} alleen: past`);
    const aloneLinks = c.links(alone.results[0]);
    assertEq(aloneLinks.map(([label]) => label).sort(), [...many].sort(), `${c.command} alleen: elk label`);
    for (const [label, id] of aloneLinks) assertEq(c.nameOf(id), `naam ${label}`, `${c.command} alleen: ${label} wijst naar het juiste item`);

    freshDocument();
    app = install();
    await chain(app, 200);
    const few = ['tmp-x1', 'tmp-x2'];
    const withRead = await runAll(app, [{ command: c.command, params: c.params(few) }, { command: 'task.list', params: { limit: 200 } }]);
    assert(withRead.compacted, `${c.command} met leesopdracht: ingekort`);
    const readLinks = c.links(withRead.results[0]);
    assertEq(readLinks.map(([label]) => label).sort(), few, `${c.command} met leesopdracht: elk label`);
    for (const [label, id] of readLinks) assertEq(c.nameOf(id), `naam ${label}`, `${c.command} met leesopdracht: ${label} wijst naar het juiste item`);

    const tooMany = await failOne(app, c.command, c.params(Array.from({ length: 900 }, (_, i) => `tmp-te-veel-${i}`)));
    assertEq(tooMany?.code, 'te_groot', `${c.command}: te veel labels vooraf geweigerd`);
  }
});

test('foutpad: ook een JSON-RPC-fout blijft binnen de grens en houdt zijn code', async () => {
  const fail = await failure(install(), `planner_${'x'.repeat(60_000)}`);
  assertEq(fail?.code, 'JSONRPC_-32602', 'code');
  assert(fail!.message.length <= SITE_APP_MAX_ERROR_CHARS, `melding past (${fail!.message.length} tekens)`);
  assert(fail!.message.startsWith('JSONRPC_-32602: Unknown tool: planner_xxx'), 'begin van de melding');
});

test('wijzigingsantwoord: niets valt weg, ook becameLiteral en clearedLagMinutes niet (review ronde 5)', async () => {
  freshDocument();
  const app = install();
  await chain(app, 80);
  const S = () => useAppStore.getState();
  const created = await runOne(app, 'calendar.update', { calendars: [{ id: 'tmp-ploeg', create: true, name: 'Ploeg' }] });
  const calendarId = created.results[0].data.calendars[0].id as string;
  assert(S().calendars.find((c) => c.id === calendarId)?.generation, 'voorwaarde: de kalender is gegenereerd');
  const seq = S().sequences[0];
  useAppStore.setState((st) => {
    const target = st.sequences.find((x) => x.id === seq.id)!;
    target.lagDays = 0;
    target.lagMinutes = 90;
  });
  const res = await runAll(app, [
    { command: 'calendar.update', params: { calendars: [{ id: calendarId, rawHolidays: [{ name: 'Sluiting', startDate: '2026-02-10', endDate: '2026-02-10' }] }] } },
    { command: 'dependency.update', params: { updates: [{ seqId: seq.id, lag: '0d' }] } },
    { command: 'schedule.criticalPath', params: {} },
    { command: 'task.list', params: { limit: 80 } },
  ]);
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'ingekort');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  const [calendar, dependency, path, list] = res.results;
  assertEq(calendar.data?.calendars?.[0]?.becameLiteral, true, 'becameLiteral blijft');
  assertEq(calendar.data?.calendars?.[0]?.id, calendarId, 'de kalenderregel blijft');
  assertEq(dependency.data?.updated?.[0]?.changes?.lag?.clearedLagMinutes, 90, 'clearedLagMinutes blijft');
  assertEq(dependency.data?.updated?.[0]?.id, seq.id, 'de relatieregel blijft');
  assertEq([path.readOutputOmitted, list.readOutputOmitted], [true, true], 'de leesuitvoer valt weg');
  assert(res.compacted!.note.includes('run such a command on its own'), 'met hoe je hem opvraagt');
  assert(!S().calendars.find((c) => c.id === calendarId)?.generation, 'de kalender is echt letterlijk geworden');
});

function shellOf(ran: Ran): number {
  const empty = (v: unknown): unknown => {
    if (Array.isArray(v)) return [];
    if (v && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>);
      if (entries.length > 0 && entries.every(([k]) => /\d/.test(k))) return {};
      return Object.fromEntries(entries.map(([k, x]) => [k, empty(x)]));
    }
    return v;
  };
  return JSON.stringify(empty({ ...ran, links: undefined, envelope: undefined })).length + 1 + (ran.links ? '"links":{},'.length : 0);
}

function assertShellsFit(results: Ran[], label: string) {
  results.forEach((ran, i) => {
    const reserve = siteAppStepReserve(ran.command);
    assert(shellOf(ran) <= reserve, `${label}: geraamte van opdracht ${i + 1} (${ran.command}) ${shellOf(ran)} > reserve ${reserve}`);
  });
}

async function roundSixSetup() {
  freshDocument();
  const app = install();
  const S = () => useAppStore.getState();
  await runOne(app, 'task.add', { tasks: Array.from({ length: 40 }, (_, i) => ({ tempId: `tmp-b${i}`, name: `Bestaand ${i}`, duration: 60 })) });
  const ids = S().tasks.map((t) => t.id);
  await runOne(app, 'dependency.add', { dependencies: [{ predecessorId: ids[0], successorId: ids[1], type: 'FS' }] });
  const crew = await runOne(app, 'resource.edit', { actions: [{ action: 'create', tempId: 'tmp-ploeg', name: 'Ploeg', type: 'LABOR', maxUnits: 1 }] });
  const resource = crew.results[0].data.created['tmp-ploeg'] as string;
  await runOne(app, 'assignment.edit', { actions: ids.map((taskId) => ({ action: 'add', taskId, resourceId: resource, unitsPerDay: 2 })) });
  const cal = await runOne(app, 'calendar.update', { calendars: [{ id: 'tmp-gegenereerd', create: true, name: 'Gegenereerd' }] });
  const calendarId = cal.results[0].data.calendars[0].id as string;
  assert(S().calendars.find((c) => c.id === calendarId)?.generation, 'voorwaarde: de kalender is gegenereerd');
  const seq = S().sequences[0];
  useAppStore.setState((st) => {
    const target = st.sequences.find((x) => x.id === seq.id)!;
    target.lagDays = 0;
    target.lagMinutes = 90;
  });
  return { app, ids, resource, calendarId, seqId: seq.id };
}

const roundSixRun = (ctx: Awaited<ReturnType<typeof roundSixSetup>>, dryRun: boolean): Call[] => [
  { command: 'calendar.update', params: { calendars: [{ id: ctx.calendarId, rawHolidays: [{ name: 'Sluiting', startDate: '2026-02-10', endDate: '2026-02-10' }] }] } },
  { command: 'dependency.update', params: { updates: [{ seqId: ctx.seqId, lag: '0d' }] } },
  { command: 'task.add', params: { tasks: [{ tempId: 'tmp-kind', name: 'Kind', duration: 2, parentId: ctx.ids[2] }] } },
  { command: 'calendar.update', params: { calendars: [newCalendar('kalender-a'), newCalendar('kalender-b')] } },
  { command: 'task.update', params: { updates: [{ id: ctx.ids[5], fields: { duration: 61 } }] } },
  { command: 'task.update', params: { updates: [{ id: ctx.ids[6], fields: { name: 'Hernoemd' } }] } },
  { command: 'task.update', params: { updates: [{ id: ctx.ids[7], fields: { duration: 59 } }] } },
  { command: 'resource.level', params: { dryRun } },
  { command: 'schedule.criticalPath', params: {} },
  { command: 'task.list', params: { limit: 200 } },
];

for (const dryRun of [true, false]) {
  test(`wijzigingsantwoord: de tien-opdrachtenrun van ronde 6 met dryRun ${dryRun} houdt alle kleine meldingen en koppelingen (fixronde 6)`, async () => {
    const ctx = await roundSixSetup();
    const S = () => useAppStore.getState();
    const res = await runAll(ctx.app, roundSixRun(ctx, dryRun));
    assertEq(res.ok, true, 'geslaagd');
    assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
    assert(res.results.every((r) => r.ok), 'alle opdrachten uitgevoerd');
    assertShellsFit(res.results, `dryRun ${dryRun}`);
    const [calendar, dependency, child, calendars, , , , level, path, list] = res.results;
    assertEq(calendar.data?.calendars?.[0]?.becameLiteral, true, 'becameLiteral staat erin');
    assertEq(dependency.data?.updated?.[0]?.changes?.lag?.clearedLagMinutes, 90, 'clearedLagMinutes staat erin');
    const phase = (child.data?.phaseTransitions ?? []) as PhaseReport[];
    assertEq(phase.length, 1, 'phaseTransitions staat erin');
    assertEq(phase[0].phaseId, ctx.ids[2], 'de fase');
    assertEq(phase[0].assignmentsMovedTo?.taskId, S().tasks.find((t) => t.name === 'Kind')!.id, 'de toewijzing ging naar het kind');
    assertEq(phase[0].assignmentsMovedTo?.resourceIds, [ctx.resource], 'welke toewijzing');
    assertEq(typeof child.links?.created?.['tmp-kind'], 'string', 'de koppeling van het kind');
    const links = (calendars.links?.calendars ?? []) as { requestedId: string; id: string }[];
    assertEq(links.map((l) => l.requestedId), ['kalender-a', 'kalender-b'], 'beide kalenderkoppelingen');
    for (const link of links) assert(S().calendars.some((c) => c.id === link.id), `${link.requestedId} wijst naar een echte kalender`);
    assertEq([path.readOutputOmitted, list.readOutputOmitted], [true, true], 'de leesuitvoer valt weg');
    const shortened = res.compacted?.shortened ?? {};
    if (dryRun) {
      assertEq(level.readOutputOmitted, true, 'de proefrun is een leesvariant: haar uitvoer valt weg');
    } else {
      const unresolved = Object.entries(shortened).find(([p]) => p.endsWith('.unresolved'));
      assert(unresolved, `unresolved is ingekort (${Object.keys(shortened).join(', ')})`);
      assertEq(unresolved![1].total, 40, 'met het totaal');
      assert(unresolved![1].omitted > 0, 'en het aantal weggelaten');
      assertEq(Object.keys(level.data?.unresolved ?? {}).length, 40 - unresolved![1].omitted, 'het aantal dat blijft klopt');
    }
  });
}

for (const labelLength of [10, 80]) {
  test(`voorcontrole: een run tot aan het maximum (labels van ${labelLength} tekens) past en houdt elke koppeling (fixronde 6)`, async () => {
    const ctx = await roundSixSetup();
    const S = () => useAppStore.getState();
    const label = (kind: string, i: number) => `tmp-${kind}${i}-`.padEnd(labelLength, 'x');
    const commandIds = ['task.add', 'calendar.update', 'resource.edit', 'resource.level', 'schedule.criticalPath', 'task.list'];
    const budget = SITE_APP_MAX_RESPONSE_CHARS - SITE_APP_REPORT_BASE_CHARS - commandIds.reduce((sum, c) => sum + siteAppStepReserve(c), 0);
    const per = (command: string) => labelLength + 2 + SITE_APP_REAL_ID_JSON_CHARS + SITE_APP_ID_LINK_COMMANDS[command].perLink;
    const nTasks = Math.floor(budget / 2 / per('task.add'));
    const nCalendars = Math.floor(budget / 4 / per('calendar.update'));
    const rest = budget - nTasks * per('task.add') - nCalendars * per('calendar.update');
    const nResources = Math.floor(rest / per('resource.edit'));
    const used = nTasks * per('task.add') + nCalendars * per('calendar.update') + nResources * per('resource.edit');
    assert(used <= budget && budget - used < per('resource.edit'), `tot aan de grens (${used} van ${budget})`);
    const commands = (extraResource: boolean): Call[] => [
      { command: 'task.add', params: { tasks: Array.from({ length: nTasks }, (_, i) => ({ tempId: label('t', i), name: `Grens ${i}`, duration: 2, ...(i === 0 ? { parentId: ctx.ids[3] } : {}) })) } },
      { command: 'calendar.update', params: { calendars: Array.from({ length: nCalendars }, (_, i) => newCalendar(label('k', i))) } },
      { command: 'resource.edit', params: { actions: Array.from({ length: nResources + (extraResource ? 1 : 0) }, (_, i) => ({ action: 'create', tempId: label('r', i), name: `Bron ${i}`, type: 'LABOR' })) } },
      { command: 'resource.level', params: { dryRun: false } },
      { command: 'schedule.criticalPath', params: {} },
      { command: 'task.list', params: { limit: 200 } },
    ];
    const before = S().tasks.length;
    const refused = await failAll(ctx.app, commands(true));
    assertEq(refused?.code, 'te_groot', 'één meer wordt vooraf geweigerd');
    assertEq(S().tasks.length, before, 'niets veranderd');

    const res = await runAll(ctx.app, commands(false));
    assertEq(res.ok, true, 'op het maximum geslaagd');
    assert(res.compacted, 'ingekort');
    assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
    assertShellsFit(res.results, `labels van ${labelLength}`);
    const [tasks, calendars, resources, level] = res.results;
    const taskLinks = tasks.links?.created ?? {};
    assertEq(Object.keys(taskLinks).length, nTasks, `alle ${nTasks} taakkoppelingen`);
    assertEq(S().tasks.find((t) => t.id === taskLinks[label('t', 7)])?.name, 'Grens 7', 'een taakkoppeling wijst naar de juiste taak');
    const calendarLinks = (calendars.links?.calendars ?? []) as { requestedId: string; id: string }[];
    assertEq(calendarLinks.map((l) => l.requestedId), Array.from({ length: nCalendars }, (_, i) => label('k', i)), `alle ${nCalendars} kalenderkoppelingen`);
    const resourceLinks = resources.links?.created ?? {};
    assertEq(Object.keys(resourceLinks).length, nResources, `alle ${nResources} resourcekoppelingen`);
    assertEq(S().resources.find((r) => r.id === resourceLinks[label('r', 3)])?.name, 'Bron 3', 'een resourcekoppeling wijst naar de juiste resource');
    assertEq((tasks.data?.phaseTransitions ?? []).length, 1, 'de faseovergang staat erin');
    assert(level.data && 'unresolved' in level.data, 'de nivellering houdt haar velden');
    assert(Object.keys(res.compacted!.shortened).every((p) => !p.includes('.links')), 'de koppelingen zijn niet ingekort');
  });
}

test('voorcontrole: 40 opdrachten task.add tot aan het maximum passen; elke opdracht blijft binnen haar reserve (fixronde 6)', async () => {
  freshDocument();
  const app = install();
  await chain(app, 2);
  const command = 'task.add';
  const per = 16 + 2 + SITE_APP_REAL_ID_JSON_CHARS + SITE_APP_ID_LINK_COMMANDS[command].perLink;
  const n = 40;
  const budget = SITE_APP_MAX_RESPONSE_CHARS - SITE_APP_REPORT_BASE_CHARS - n * siteAppStepReserve(command) - siteAppStepReserve('task.list');
  const total = Math.floor(budget / per);
  const label = (i: number) => `tmp-${String(i).padStart(5, '0')}-`.padEnd(16, 'x');
  let next = 0;
  const commands: Call[] = Array.from({ length: n }, (_, k) => {
    const count = Math.floor(total / n) + (k < total % n ? 1 : 0);
    return { command, params: { tasks: Array.from({ length: count }, () => { const i = next++; return { tempId: label(i), name: `Opdracht ${k} taak ${i} met een naam die het antwoord laat groeien`, duration: 1 }; }) } };
  });
  assertEq(next, total, `${total} koppelingen tot aan de grens`);
  const res = await runAll(app, [...commands, { command: 'task.list', params: { limit: 400 } }]);
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'ingekort');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  assertEq(res.results.reduce((sum, r) => sum + Object.keys(r.links?.created ?? {}).length, 0), total, 'elke koppeling');
  assertEq(res.results[n].readOutputOmitted, true, 'de leesopdracht valt weg');
  assertShellsFit(res.results, '40 opdrachten');
});

test('wijzigingsantwoord: zonder verzameling om in te korten wordt een lange losse tekst ingekort, niet weggelaten (fixronde 6)', async () => {
  freshDocument();
  const app = install();
  const name = `Project ${'x'.repeat(40_000)}`;
  const res = await runOne(app, 'project.update', { name });
  assertEq(res.ok, true, 'geslaagd');
  assertEq(useAppStore.getState().project.name, name, 'de naam is echt gezet');
  assert(fits(res), `past (${JSON.stringify(res).length} tekens)`);
  const shortened = res.compacted?.shortened ?? {};
  const [ran] = res.results;
  for (const [path, value] of [['results[0].envelope.documentTitle', ran.envelope?.documentTitle], ['results[0].data.project.name', ran.data?.project?.name]]) {
    assertEq(shortened[path]?.total, name.length, `${path}: ingekort, met de oorspronkelijke lengte`);
    assert(typeof value === 'string' && value.startsWith('Project x') && value.endsWith('…'), `${path}: het begin blijft`);
  }
});

/** Een kraan met twee parallelle taken (overbelast), na 200 taken in een keten: nivelleren heeft iets te zeggen. */
async function levelSetup() {
  freshDocument();
  const app = install();
  await chain(app, 200);
  const S = () => useAppStore.getState();
  const res = await runOne(app, 'resource.edit', { actions: [{ action: 'create', tempId: 'tmp-kraan', name: 'Kraan', type: 'LABOR', maxUnits: 1 }] });
  const kraan = res.results[0].data.created['tmp-kraan'] as string;
  const first = S().tasks[0].id;
  await runOne(app, 'task.add', { tasks: [{ tempId: 'tmp-p1', name: 'Parallel 1', duration: 3 }, { tempId: 'tmp-p2', name: 'Parallel 2', duration: 3 }] });
  const [p1, p2] = S().tasks.filter((t) => t.name.startsWith('Parallel')).map((t) => t.id);
  await runOne(app, 'assignment.edit', { actions: [p1, p2, first].map((taskId) => ({ action: 'add', taskId, resourceId: kraan, unitsPerDay: 1 })) });
  return app;
}

const levelRun = (app: SiteAppTools, dryRun: boolean, limit: number) =>
  runAll(app, [{ command: 'resource.level', params: { dryRun } }, { command: 'task.list', params: { limit } }]);

test('wijzigingsantwoord: resource.level({dryRun: true}) naast een leesopdracht is een leesvariant (fixronde 6)', async () => {
  const app = await levelSetup();
  const res = await levelRun(app, true, 200);
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'ingekort');
  assert(fits(res), 'past');
  assertEq(res.results.map((r) => r.readOutputOmitted), [true, true], 'de proefrun en de leesopdracht vallen weg, met een vlag');
});

test('wijzigingsantwoord: resource.level({dryRun: false}) naast een leesopdracht, ingekort gelijk aan onverkort', async () => {
  const whole = await levelRun(await levelSetup(), false, 2);
  assertEq(whole.compacted, undefined, 'met een kleine leesopdracht niet ingekort');
  const res = await levelRun(await levelSetup(), false, 200);
  assertEq(res.ok, true, 'geslaagd');
  assert(res.compacted, 'ingekort');
  assert(fits(res), 'past');
  assertEq(res.results[1].readOutputOmitted, true, 'de leesuitvoer valt weg');
  assertEq(res.results[0].readOutputOmitted, undefined, 'de echte nivellering blijft');
  const alone = whole.results[0].data ?? {};
  const inRun = res.results[0].data ?? {};
  const plain = (v: unknown) => { const seen = new Map<string, string>(); return JSON.stringify(v).replace(/(task|res|cal)-[a-z0-9]+/g, (id) => { if (!seen.has(id)) seen.set(id, `#${seen.size}`); return seen.get(id)!; }); };
  assertEq(plain(inRun), plain(alone), 'de nivelleeruitvoer is volledig, veld voor veld');
});

await run();
