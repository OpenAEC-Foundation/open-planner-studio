import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, command, type CommandContextOverrides } from './harness';
import { taskCommands } from '@/commands/tasks';
import { runCommands } from '@/commands/runCommands';
import { TASK_FIELD_NAMES, TASK_FIELD_SCHEMA_PROPERTIES, TASK_FIELD_SCHEMA_PROPERTIES_BARE } from '@/commands/taskFields';
import { checkParams } from '@/commands/check';
import type { CommandContext, CommandResult, CommandOk, CommandErr } from '@/commands/command';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { parseInstant } from '@/utils/dateUtils';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: store.getState().activeDocumentId,
    ...over,
  });
}

async function call(name: string, args: unknown, ctx: CommandContext = makeCtx()): Promise<CommandResult> {
  return await command(name, args, ctx);
}
function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : (res as CommandErr).error}`);
  return (res as CommandOk).data as any;
}
function rejections(res: CommandResult): { id: string; reason: string }[] {
  assert(res.ok, `verwachtte ok (met zachte weigering), kreeg fout: ${res.ok ? '' : (res as CommandErr).error}`);
  return (res as CommandOk).itemRejections ?? [];
}
function refusal(res: CommandResult): string {
  assert(!res.ok && (res as CommandErr).code === 'VALIDATION', `verwachtte VALIDATION, kreeg: ${JSON.stringify(res)}`);
  return (res as CommandErr).error;
}
const taskById = (id: string) => store.getState().tasks.find((t) => t.id === id);
const byName = (name: string) => store.getState().tasks.find((t) => t.name === name)!;
function reset(): void {
  store.getState().newProject();
}
function withStatusDate(date = '2027-01-04'): void {
  store.setState((s) => { s.project.statusDate = date; });
}
function seedTask(name = 'Taak', duration = 5): string {
  const id = store.getState().addTask({ name });
  store.setState((s) => {
    const t = s.tasks.find((x) => x.id === id)!;
    t.time.scheduleDuration = duration;
  });
  return id;
}

test('update_tasks.fields kent precies de velden van add_tasks, ook het taakveld `description`', () => {
  const sorted = (keys: Iterable<string>) => [...keys].sort();
  assertEq(sorted(Object.keys(TASK_FIELD_SCHEMA_PROPERTIES)), sorted(TASK_FIELD_NAMES), 'volledige set = allowlist');
  assertEq(sorted(Object.keys(TASK_FIELD_SCHEMA_PROPERTIES_BARE)), sorted(TASK_FIELD_NAMES), 'kale set = allowlist');
  const def = taskCommands.find((t) => t.id === 'task.update')!;
  const items = (def.params as any).properties.updates.items;
  assertEq(sorted(Object.keys(items.properties.fields.properties)), sorted(TASK_FIELD_NAMES), 'fields = allowlist');
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v === null || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>)
      .filter(([k, x]) => !(k === 'description' && typeof x === 'string')).map(([k, x]) => [k, strip(x)]));
  };
  assertEq(strip(TASK_FIELD_SCHEMA_PROPERTIES_BARE), strip(TASK_FIELD_SCHEMA_PROPERTIES), 'alleen teksten weg');
  const args = { updates: [{ id: 't1', fields: { description: 'Vorstvrij uitvoeren' } }] };
  assertEq(checkParams(def.id, def.params, args), null,
    'een omschrijving wijzigen is geldig volgens het schema, ook als een client tot op elk niveau toetst');
});

test('add_tasks: `duration` landt ECHT op time.scheduleDuration (was: altijd de default 5)', async () => {
  reset();
  const res = await call('task.add', {
    tasks: [
      { tempId: 'tmp-a', name: 'Fundering', duration: 10 },
      { tempId: 'tmp-b', name: 'Ruwbouw', duration: 3, durationType: 'ELAPSEDTIME' },
      { tempId: 'tmp-c', name: 'Zonder duur' },
    ],
  });
  okData(res);
  assertEq(byName('Fundering').time.scheduleDuration, 10, 'duration 10 landde op scheduleDuration');
  assertEq(byName('Ruwbouw').time.scheduleDuration, 3, 'duration 3 landde op scheduleDuration');
  assertEq(byName('Ruwbouw').time.durationType, 'ELAPSEDTIME', 'durationType landde');
  assertEq(byName('Fundering').time.durationType, 'WORKTIME', 'default durationType blijft WORKTIME');
  assertEq(byName('Zonder duur').time.scheduleDuration, 5, 'zonder duration blijft de default van 5 werkdagen');
  const f = byName('Fundering').time;
  assert(f.scheduleFinish > f.scheduleStart, 'scheduleFinish is uit de duur afgeleid');
  assert(f.earlyStart !== '' && f.earlyFinish !== '', 'de CPM-datums zijn na de eind-runCPM gevuld');
});

test('add_tasks: mijlpaal + duration > 0 ⇒ nette VALIDATION-fout, NIETS aangemaakt', async () => {
  reset();
  const before = store.getState().tasks.length;
  const res = await call('task.add', {
    tasks: [{ tempId: 'tmp-m', name: 'Oplevering', isMilestone: true, duration: 4 }],
  });
  assertEq(res.ok, false, 'een mijlpaal met duur > 0 hoort te falen');
  assertEq((res as CommandErr).code, 'VALIDATION', 'de code is VALIDATION (geen throw uit de draft-laag)');
  assert(/milestone/i.test((res as CommandErr).error), `de fout benoemt de mijlpaal-regel: ${(res as CommandErr).error}`);
  assertEq(store.getState().tasks.length, before, 'er is geen enkele taak aangemaakt');

  const ok = await call('task.add', { tasks: [{ tempId: 'tmp-m2', name: 'Oplevering', isMilestone: true }] });
  okData(ok);
  assertEq(byName('Oplevering').time.scheduleDuration, 0, 'een mijlpaal krijgt duur 0');
});

test('add_tasks: negatieve of niet-eindige duur ⇒ VALIDATION', async () => {
  reset();
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '10']) {
    const res = await call('task.add', { tasks: [{ tempId: 'tmp-x', name: 'X', duration: bad }] });
    assertEq(res.ok, false, `duration ${String(bad)} hoort geweigerd te worden`);
    assertEq((res as CommandErr).code, 'VALIDATION', 'code VALIDATION');
  }
  assertEq(store.getState().tasks.length, 0, 'geen enkele taak aangemaakt');
});

test('add_tasks: een onbekende sleutel is een HARDE fout (nooit stil gedropt)', async () => {
  reset();
  const res = await call('task.add', {
    tasks: [{ tempId: 'tmp-a', name: 'Fundering', duration_days: 10 }],
  });
  assertEq(res.ok, false, 'een onbekend veld hoort de call te laten falen');
  const err = (res as CommandErr).error;
  assert(err.includes('duration_days'), `de fout noemt de rotte sleutel: ${err}`);
  assert(err.includes('duration'), `de fout noemt de toegestane velden: ${err}`);
  assertEq(store.getState().tasks.length, 0, 'geen taak aangemaakt');
});

test('update_tasks: fields.duration wijzigt de duur ECHT (regressie: stille no-op)', async () => {
  reset();
  withStatusDate();
  const id = seedTask('Fundering', 5);
  okData(await call('task.update', { updates: [{ id, progress: { completion: 40 } }] }));
  const beforeEarlyStart = taskById(id)!.time.earlyStart;

  const res = await call('task.update', { updates: [{ id, fields: { duration: 12 } }] });
  const data = okData(res);
  assertEq(rejections(res).length, 0, 'geen weigeringen');
  assertEq(data.updated, [id], 'de taak staat in updated');
  const t = taskById(id)!;
  assertEq(t.time.scheduleDuration, 12, 'de duur is ECHT gewijzigd (time.scheduleDuration)');
  assert(!('duration' in (t as unknown as Record<string, unknown>)), 'er staat geen rommelveld `duration` op de taak');
  assertEq(t.time.completion, 0.4 * 5 / 12, 'completion overleefde de duur-wijziging (gedane werk gelijk)');
  assertEq(t.time.remainingTime, 10, 'restduur = nieuwe duur − gedane werk');
  assert(t.time.actualStart !== undefined, 'actualStart (uit het voortgangspad) overleefde');
  assert(t.time.earlyStart !== '' && t.time.lateFinish !== '', 'CPM-datums zijn gevuld gebleven');
  assertEq(t.time.earlyStart, beforeEarlyStart, 'de vroege start bleef gelijk (alleen de duur wijzigde)');
  assert(t.time.earlyFinish > t.time.earlyStart, 'de langere duur is doorgerekend');
});

test('update_tasks: onbekend veld ⇒ VALIDATION die het veld noemt en GEEN enkele mutatie', async () => {
  reset();
  const id = seedTask('Fundering', 5);
  const res = await call('task.update', {
    updates: [{ id, fields: { name: 'Nieuwe naam', duration_days: 10 } }],
  });
  assertEq(res.ok, false, 'geweigerd');
  assertEq((res as CommandErr).code, 'VALIDATION', 'VALIDATION');
  const reason = (res as CommandErr).error;
  assert(reason.startsWith('task.update: updates[0].fields.duration_days is not a parameter.'), `bruikbare reden: ${reason}`);
  assert(/duration, durationUnit, durationType/.test(reason), `de reden somt de toegestane velden op: ${reason}`);
  const t = taskById(id)!;
  assertEq(t.name, 'Fundering', 'de naam is NIET gewijzigd');
  assertEq(t.time.scheduleDuration, 5, 'de duur is niet gewijzigd');
  assert(!('duration_days' in (t as unknown as Record<string, unknown>)), 'er is geen rommelveld op de taak beland');
});

test('update_tasks: mspTaskType/effortDriven/timephasedContours zijn read-only (gerichte hint, geen mutatie)', async () => {
  reset();
  const id = seedTask('Fundering', 5);

  const msp = refusal(await call('task.update', { updates: [{ id, fields: { mspTaskType: 'FIXED_WORK' } }] }));
  assert(msp.includes('fields.mspTaskType is not a parameter: '), `gerichte hint: ${msp}`);
  assert(/\.mpp/.test(msp), `de reden legt uit WAAROM: ${msp}`);

  const effort = refusal(await call('task.update', { updates: [{ id, fields: { effortDriven: true } }] }));
  assert(effort.includes('fields.effortDriven is not a parameter: '), `gerichte hint: ${effort}`);

  const contours = refusal(await call('task.update', {
    updates: [{ id, fields: { timephasedContours: [{ resourceUid: 1, periods: [] }] } }],
  }));
  assert(contours.includes('fields.timephasedContours is not a parameter: '), `gerichte hint: ${contours}`);

  const t = taskById(id)!;
  assert(t.mspTaskType === undefined, 'mspTaskType niet gezet');
  assert(t.effortDriven === undefined, 'effortDriven niet gezet');
  assert(t.timephasedContours === undefined, 'timephasedContours niet gezet');
});

test('X9: p6DurationType/p6ActivityType zijn via de echte MCP-update runtime read-only', async () => {
  reset();
  const id = seedTask('P6-brondata', 5);
  const before = JSON.stringify(taskById(id));

  for (const [field, value] of [
    ['p6DurationType', 'DT_FixedRate'],
    ['p6ActivityType', 'TT_LOE'],
  ] as const) {
    const reason = refusal(await call('task.update', {
      updates: [{ id, fields: { [field]: value } }],
    }));
    assert(reason.includes(`fields.${field} is not a parameter: `), `de weigering noemt ${field}: ${reason}`);
    assert(/P6|\.xer/.test(reason), `de weigering motiveert ${field}: ${reason}`);
  }

  assertEq(JSON.stringify(taskById(id)), before, 'beide geweigerde MCP-calls laten de taak byte-identiek');
});

test('wbsCode schrijven wordt geweigerd, zoals de leestools uitleggen', async () => {
  reset();
  const id = seedTask('WBS blijft afgeleid', 5);
  const before = JSON.stringify(taskById(id));
  const reason = refusal(await call('task.update', { updates: [{ id, fields: { wbsCode: '9.9' } }] }));
  assert(/fields\.wbsCode is not a parameter: the WBS code is derived/.test(reason), `weigering legt de afgeleide WBS uit: ${reason}`);
  assertEq(JSON.stringify(taskById(id)), before, 'taak blijft byte-identiek');

  const count = store.getState().tasks.length;
  const added = await call('task.add', { tasks: [{ tempId: 'ongeldige-wbs', name: 'Ongeldige WBS', wbsCode: '9.9' }] });
  const addError = refusal(added);
  assert(/tasks\[0\]\.wbsCode is not a parameter: the WBS code is derived/.test(addError),
    `toevoegen weigert specifiek de afgeleide WBS: ${addError}`);
  assertEq(store.getState().tasks.length, count, 'geen taak aangemaakt bij ongeldige invoer');
});

test('update_tasks: fields.time wordt geweigerd en laat de hele time-tak intact', async () => {
  reset();
  withStatusDate();
  const id = seedTask('Fundering', 5);
  okData(await call('task.update', { updates: [{ id, progress: { completion: 40 } }] }));
  const before = JSON.stringify(taskById(id)!.time);

  const time = refusal(await call('task.update', {
    updates: [{ id, fields: { time: { durationType: 'WORKTIME', scheduleDuration: 99 } } }],
  }));
  assert(time.includes('fields.time is not a parameter: ') && /`duration`/.test(time), `de reden wijst naar \`duration\`: ${time}`);
  assertEq(JSON.stringify(taskById(id)!.time), before, 'de time-tak is byte-identiek gebleven');

  const status = refusal(await call('task.update', { updates: [{ id, fields: { status: 'COMPLETED' } }] }));
  assert(/progress/.test(status), `\`status\` in fields verwijst naar \`progress\`: ${status}`);
  assertEq(JSON.stringify(taskById(id)!.time), before, 'nog steeds byte-identiek');
});

test('update_tasks: mijlpaal + duration > 0 ⇒ zachte weigering, mijlpaal blijft 0', async () => {
  reset();
  const id = store.getState().addTask({ name: 'Oplevering', isMilestone: true });
  const res = await call('task.update', { updates: [{ id, fields: { duration: 7 } }] });
  const rej = rejections(res);
  assertEq(rej.length, 1, 'geweigerd');
  assert(/milestone/i.test(rej[0].reason), `de reden noemt de mijlpaal-regel: ${rej[0].reason}`);
  assertEq(taskById(id)!.time.scheduleDuration, 0, 'de mijlpaal houdt duur 0');
});

test('update_tasks: een duur-wijziging WIST een achtergebleven durationMinutes (uur-bron)', async () => {
  reset();
  const id = seedTask('Uur-taak', 2);
  store.setState((s) => {
    const t = s.tasks.find((x) => x.id === id)!;
    t.time.durationMinutes = 2 * 8 * 60;
  });
  okData(await call('task.update', { updates: [{ id, fields: { duration: 6 } }] }));
  const t = taskById(id)!;
  assertEq(t.time.scheduleDuration, 6, 'de dag-duur is gezet');
  assertEq(t.time.durationMinutes, undefined, 'de minuten-bron is gewist (anders zou die de dag-duur stil overrulen)');
});

test('add/update/get_task/overview: dagen en uren blijven hun native eenheid via MCP', async () => {
  reset();
  store.setState((s) => {
    s.calendar.workTime = {
      byWeekday: {
        1: [{ start: 480, end: 960 }], 2: [{ start: 480, end: 960 }],
        3: [{ start: 480, end: 960 }], 4: [{ start: 480, end: 960 }],
        5: [{ start: 480, end: 960 }], 6: [], 7: [],
      },
    };
  });
  const created = okData(await call('task.add', {
    tasks: [
      { tempId: 'tmp-hour', name: 'Uurtaak', duration: 12, durationUnit: 'hours' },
      { tempId: 'tmp-day', name: 'Dagtaak', duration: 2 },
    ],
  }));
  const id = created.created['tmp-hour'];
  let task = taskById(id)!;
  assertEq(task.time.durationUnit, 'hours', 'aanmaak bewaart hours als native eenheid');
  assertEq(task.time.durationMinutes, 720, 'aanmaak bewaart exact 720 minuten');
  assertEq(task.time.scheduleDuration, 1.5, 'afgeleid dagequivalent volgt de 8-uurskalender');

  const overview = okData(await call('document.inspect', {}));
  const dayRow = overview.tasks.find((row: any) => row.id === created.created['tmp-day']);
  const hourRow = overview.tasks.find((row: any) => row.id === id);
  assertEq([dayRow.dur, dayRow.durUnit], [2, 'days'], 'overzicht: dagduur met eenheid');
  assertEq([hourRow.dur, hourRow.durUnit], [12, 'hours'], 'overzicht: native uren, geen dagequivalent');

  okData(await call('task.update', {
    updates: [{ id, fields: { duration: 10, durationUnit: 'hours' } }],
  }));
  task = taskById(id)!;
  assertEq(task.time.durationMinutes, 600, 'update wijzigt de native uurbron');
  const read = okData(await call('task.get', { taskId: id }));
  assertEq(read.duration, 10, 'get_task geeft de native uurwaarde terug');
  assertEq(read.durationUnit, 'hours', 'get_task benoemt de native eenheid');
  const updated = okData(await call('document.inspect', {}));
  const updatedHourRow = updated.tasks.find((row: any) => row.id === id);
  assertEq([updatedHourRow.dur, updatedHourRow.durUnit], [10, 'hours'], 'overzicht houdt na update de native uurwaarde');
});

test('durationUnit zonder duration en uren zonder werkblokken worden geweigerd zonder herinterpretatie', async () => {
  reset();
  store.setState((s) => { delete s.calendar.workTime; s.calendar.workDays = []; });
  const id = seedTask('Dagen', 2);
  const unitOnly = await call('task.update', { updates: [{ id, fields: { durationUnit: 'hours' } }] });
  assert(/together with `duration`/.test(rejections(unitOnly)[0].reason), 'unit-only legt de atomaire wijzigingsregel uit');
  const noBlocks = await call('task.update', {
    updates: [{ id, fields: { duration: 12, durationUnit: 'hours' } }],
  });
  assert(/concrete work blocks/.test(rejections(noBlocks)[0].reason), 'urentaak zonder blokken wordt gericht geweigerd');
  assertEq(taskById(id)!.time.durationUnit, 'days', 'de bestaande dagidentiteit bleef behouden');
  assertEq(taskById(id)!.time.scheduleDuration, 2, 'de bestaande daghoeveelheid bleef behouden');
});

test('duration in dagen: een fractie wordt geaccepteerd en exact bewaard, en de teksten zeggen dat ook', async () => {
  reset();
  const created = okData(await call('task.add', { tasks: [
    { tempId: 'tmp-f', name: 'Keuring', duration: 2.5 },
    { tempId: 'tmp-3', name: 'Drie', duration: 3 },
  ] }));
  const id = created.created['tmp-f'];
  assertEq(taskById(id)!.time.scheduleDuration, 2.5, 'add_tasks bewaart 2.5 dag exact (niet afgerond)');
  assertEq(taskById(id)!.time.durationUnit, 'days', 'het blijft een dagtaak');
  const drie = taskById(created.created['tmp-3'])!.time;
  const fractie = taskById(id)!.time;
  assertEq(fractie.earlyStart, drie.earlyStart, '2.5 dag begint op dezelfde dag als een taak van 3');
  assertEq(fractie.earlyFinish.slice(0, 10), drie.earlyFinish.slice(0, 10), '2.5 dag eindigt op de derde werkdag');
  const eng = new CalendarEngine(store.getState().calendar);
  assertEq(eng.workMinutesBetween(parseInstant(fractie.earlyFinish), parseInstant(drie.earlyFinish)), eng.hoursPerDay * 30,
    '2.5 dag eindigt een halve werkdag vóór de taak van 3');
  okData(await call('task.update', { updates: [{ id, fields: { duration: 0.5 } }] }));
  assertEq(taskById(id)!.time.scheduleDuration, 0.5, 'update_tasks bewaart 0.5 dag exact');

  const hints = [
    refusal(await call('task.update', { updates: [{ id, fields: { scheduleDuration: 2.5 } }] })),
    refusal(await call('task.update', { updates: [{ id, fields: { time: { scheduleDuration: 2.5 } } }] })),
  ];
  for (const h of hints) {
    assert(h !== '' && !/whole days/i.test(h), `de weigerhint belooft geen "hele dagen": ${h}`);
    assert(/fraction/i.test(h), `de weigerhint zegt dat een fractie mag: ${h}`);
  }
  const desc = String((TASK_FIELD_SCHEMA_PROPERTIES.duration as { description?: unknown }).description ?? '');
  assert(/fraction/i.test(desc) && !/whole days/i.test(desc), `de schemabeschrijving van \`duration\` noemt de fractie: ${desc}`);
  assertEq(taskById(id)!.time.scheduleDuration, 0.5, 'de geweigerde pogingen veranderden niets');
});

test('update_tasks: constraint / deadline / calendarId — gevalideerd, niet blind gemerged', async () => {
  reset();
  const id = seedTask('Fundering', 5);

  okData(await call('task.update', {
    updates: [{ id, fields: { constraint: { type: 'SNET', date: '2026-05-04' }, deadline: '2026-06-01' } }],
  }));
  assertEq(taskById(id)!.constraint, { type: 'SNET', date: '2026-05-04T07:00' }, 'de constraint landde');
  assertEq(taskById(id)!.deadline, '2026-06-01T16:00', 'de deadline landde');

  okData(await call('task.update', { updates: [{ id, fields: { constraint: null, deadline: null } }] }));
  assertEq(taskById(id)!.constraint, undefined, 'constraint gewist');
  assertEq(taskById(id)!.deadline, undefined, 'deadline gewist');

  const softlyRejected = [
    { constraint: { type: 'SNET' } },
    { constraint: { type: 'SNET', date: '2026-05-04', hard: true } },
    { deadline: 'volgende week' },
    { calendarId: 'cal-bestaat-niet' },
    { name: '' },
  ];
  for (const fields of softlyRejected) {
    const res = await call('task.update', { updates: [{ id, fields }] });
    assertEq(rejections(res).length, 1, `geweigerd: ${JSON.stringify(fields)}`);
  }
  const refused: [Record<string, unknown>, string][] = [
    [{ constraint: { type: 'BESTAAT-NIET', date: '2026-05-04' } }, 'task.update: updates[0].fields.constraint.type must be one of ['],
    [{ priority: 5000 }, 'task.update: updates[0].fields.priority must be ≤ 1000, got 5000'],
  ];
  for (const [fields, message] of refused) {
    const res = await call('task.update', { updates: [{ id, fields }] });
    assertEq((res as CommandErr).code, 'VALIDATION', `geweigerd: ${JSON.stringify(fields)}`);
    assert((res as CommandErr).error.startsWith(message), `de fout noemt het veld: ${(res as CommandErr).error}`);
  }
  assertEq(taskById(id)!.constraint, undefined, 'geen enkele rotte constraint landde');
  assertEq(taskById(id)!.name, 'Fundering', 'de naam bleef geldig');

  okData(await call('task.update', { updates: [{ id, fields: { calendarId: store.getState().calendar.id } }] }));
  assertEq(taskById(id)!.calendarId, store.getState().calendar.id, 'een bestaande kalender-id landt');
});

test('duur op een fase wordt geweigerd zonder schijnsucces of deelwijziging', async () => {
  reset();
  const parent = store.getState().addTask({ name: 'Fase' });
  const child = store.getState().addTask({ name: 'Kind', parentId: parent });
  store.getState().runCPM();
  const before = JSON.stringify(taskById(parent));
  const history = store.getState().historyEvents.length;
  for (const fields of [{ duration: 20, name: 'Mag niet landen' }, { duration: 0 }, { duration: 8, durationUnit: 'hours' }]) {
    const res = await call('task.update', { updates: [{ id: parent, fields }] });
    assertEq(okData(res).updated, [], 'fase niet als bijgewerkt gerapporteerd');
    assert(/summary.*duration.*derived|duration.*summary.*derived/i.test(rejections(res)[0]?.reason ?? ''), 'gerichte reden over afgeleide duur');
    assertEq(JSON.stringify(taskById(parent)), before, 'het hele fields-blok blijft onaangeroerd');
  }
  assertEq(store.getState().historyEvents.length, history, 'alleen weigeren maakt geen undo-stap');
  okData(await call('task.update', { updates: [{ id: child, fields: { duration: 2 } }] }));
  assertEq(taskById(child)!.time.scheduleDuration, 2, 'duur van bladtaak blijft schrijfbaar');

  const empty = store.getState().addTask({ name: 'Lege geïmporteerde WBS' });
  store.setState(st => { st.tasks.find(t => t.id === empty)!.isSummary = true; });
  const res = await call('task.update', { updates: [{ id: empty, fields: { duration: 20 } }] });
  assertEq(okData(res).updated, [], 'ook expliciete lege samenvatting weigert duur');
  assertEq(rejections(res).length, 1, 'expliciete fase krijgt één weigering');
});

test('add_tasks weigert een expliciete duur op een nieuwe ouder, ongeacht volgorde', async () => {
  for (const reverse of [false, true]) {
    reset();
    const items = [{ tempId: 'tmp-phase', name: 'Fase', duration: 20 }, { tempId: 'tmp-child', name: 'Kind', parentId: 'tmp-phase', duration: 2 }];
    const before = JSON.stringify(store.getState().tasks);
    const history = store.getState().historyEvents.length;
    const res = await call('task.add', { tasks: reverse ? items.reverse() : items });
    assertEq(res.ok, false, 'de hele ongeldige aanmaak wordt geweigerd');
    assertEq((res as CommandErr).code, 'VALIDATION', 'duidelijke validatiefout');
    assertEq(JSON.stringify(store.getState().tasks), before, 'geen halve taakboom');
    assertEq(store.getState().historyEvents.length, history, 'geen lege undo-stap');
  }
  const valid = await call('task.add', { tasks: [
    { tempId: 'tmp-phase', name: 'Fase' }, { tempId: 'tmp-child', name: 'Kind', parentId: 'tmp-phase', duration: 2 },
  ] });
  okData(valid);
  assertEq(byName('Fase').time.scheduleDuration, 2, 'zonder expliciete ouderduur wordt de fase correct afgeleid');

  const countBefore = store.getState().tasks.length;
  const failedRun = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-earlier', name: 'Eerder uitgevoerd', duration: 1 }] } },
    { command: 'task.add', params: { tasks: [
      { tempId: 'tmp-invalid-parent', name: 'Ongeldige fase', duration: 20 },
      { tempId: 'tmp-new-child', name: 'Nieuw kind', parentId: 'tmp-invalid-parent', duration: 2 },
    ] } },
  ], makeCtx());
  assertEq(failedRun.ok, false, 'ongeldige ouderduur is ook in een run een harde fout');
  assertEq(failedRun.code, 'VALIDATION', 'VALIDATION');
  assertEq(failedRun.results.map((r) => r.ok), [true, false], 'de eerste opdracht liep, de tweede niet');
  assertEq(store.getState().tasks.length, countBefore + 1, 'alleen de eerdere opdracht staat er; geen halve taakboom');
  assert(!store.getState().tasks.some((t) => t.name === 'Ongeldige fase' || t.name === 'Nieuw kind'), 'niets van de geweigerde opdracht');
});

test('runCommands meldt de geweigerde faseduur en werkt geldige bladtaken wel bij', async () => {
  reset();
  const res = await runCommands([
    { command: 'task.add', params: { tasks: [
      { tempId: 'tmp-phase', name: 'Fase' }, { tempId: 'tmp-child', name: 'Kind', parentId: 'tmp-phase', duration: 2 },
    ] } },
    { command: 'task.update', params: { updates: [
      { id: 'tmp-phase', fields: { duration: 20 } }, { id: 'tmp-child', fields: { duration: 3 } },
    ] } },
  ], makeCtx());
  assertEq(res.ok, true, `de run slaagt: ${res.error}`);
  const second = res.results[1];
  const rejected = second.ok ? second.itemRejections ?? [] : [];
  assertEq(rejected.length, 1, 'weigering zichtbaar in het resultaat');
  assert(/summary.*duration.*derived|duration.*summary.*derived/i.test(rejected[0].reason), 'gerichte reden');
  assertEq(byName('Kind').time.scheduleDuration, 3, 'geldige bladtaak bijgewerkt');
  assertEq(byName('Fase').time.scheduleDuration, 3, 'fase volgt het kind, niet de geweigerde 20');
});

test('update_tasks: isMilestone ⇒ duur 0; verzameltaak/taak-met-toewijzing wordt geweigerd', async () => {
  reset();
  const id = seedTask('Oplevering', 5);
  okData(await call('task.update', { updates: [{ id, fields: { isMilestone: true } }] }));
  assertEq(taskById(id)!.isMilestone, true, 'de taak is nu een mijlpaal');
  assertEq(taskById(id)!.time.scheduleDuration, 0, 'de duur is op 0 gezet');

  const parent = store.getState().addTask({ name: 'Fase' });
  store.getState().addTask({ name: 'Kind', parentId: parent });
  const res = await call('task.update', { updates: [{ id: parent, fields: { isMilestone: true } }] });
  assertEq(rejections(res).length, 1, 'een verzameltaak kan geen mijlpaal worden');
  assertEq(taskById(parent)!.isMilestone, false, 'de verzameltaak bleef ongewijzigd');

  const emptyWbs = store.getState().addTask({ name: 'Lege P6-WBS' });
  store.setState((s) => {
    const task = s.tasks.find((candidate) => candidate.id === emptyWbs)!;
    task.isSummary = true;
  });
  const emptyWbsResult = await call('task.update', {
    updates: [{ id: emptyWbs, fields: { isMilestone: true } }],
  });
  assertEq(rejections(emptyWbsResult).length, 1,
    'een expliciete lege WBS-samenvatting kan via MCP geen mijlpaal worden');
  assertEq(taskById(emptyWbs)!.isMilestone, false,
    'de expliciete lege WBS-samenvatting bleef ongewijzigd');
});

test('update_tasks: een geweigerd fields-blok blokkeert het progress-pad van hetzelfde item NIET', async () => {
  reset();
  withStatusDate();
  const id = seedTask('Fundering', 5);
  const res = await call('task.update', {
    updates: [{ id, fields: { calendarId: 'cal-bestaat-niet' }, progress: { completion: 25 } }],
  });
  assertEq(rejections(res).length, 1, 'het fields-blok is geweigerd');
  assertEq(okData(res).updated, [id], 'het progress-pad is wél toegepast (bewuste granulariteit)');
  assertEq(taskById(id)!.time.completion, 0.25, 'de voortgang landde');
});

test('runCommands: task.add-duur + task.update-duur landen, via de tempId-vervanging', async () => {
  reset();
  const res = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-f', name: 'Fundering', duration: 10 }] } },
    { command: 'task.update', params: { updates: [{ id: 'tmp-f', fields: { duration: 15, name: 'Fundering XL' } }] } },
  ], makeCtx());
  assertEq(res.results.map((r) => r.ok), [true, true], `beide opdrachten liepen: ${res.error}`);
  const t = byName('Fundering XL');
  assertEq(t.time.scheduleDuration, 15, 'de duur uit de update-opdracht landde (via de tempId-vervanging)');
});

test('runCommands: een onbekend veld in task.update ⇒ niets uitgevoerd, de fout noemt het veld', async () => {
  reset();
  const before = store.getState().tasks.length;
  const res = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-f', name: 'Fundering', duration: 8 }] } },
    { command: 'task.update', params: { updates: [{ id: 'tmp-f', fields: { duration_days: 20 } }] } },
  ], makeCtx());
  assertEq(res.ok, false, 'de run wordt geweigerd');
  assertEq(res.code, 'VALIDATION', 'VALIDATION');
  assert(String(res.error).startsWith('Nothing was run. Command 2: task.update: updates[0].fields.duration_days is not a parameter.'),
    `de fout noemt het veld: ${res.error}`);
  assertEq(store.getState().tasks.length, before, 'ook de eerste opdracht liep niet');
});

test('runCommands: mijlpaal + duration > 0 stopt de run bij die opdracht', async () => {
  reset();
  const before = store.getState().tasks.length;
  const res = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-a', name: 'Blijft staan', duration: 3 }] } },
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-m', name: 'Mijlpaal', isMilestone: true, duration: 2 }] } },
  ], makeCtx());
  assertEq(res.ok, false, 'de run faalt');
  assertEq(res.code, 'VALIDATION', 'code VALIDATION');
  assertEq(res.results.map((r) => r.ok), [true, false], 'de eerste opdracht liep, de tweede niet');
  assertEq(store.getState().tasks.length, before + 1, 'alleen de eerste opdracht staat er');
  assert(!store.getState().tasks.some((t) => t.name === 'Mijlpaal'), 'de mijlpaal is niet aangemaakt');
});

function seedTimephasedWindow(id: string): void {
  store.setState((s) => {
    const t = s.tasks.find((x) => x.id === id)!;
    t.timephasedFinishFloor = '2026-08-10T17:00';
    t.timephasedStartAnchor = '2026-08-03T08:00';
  });
}

test('update_tasks: een duur-wijziging die sturing loslaat draagt timephasedGuidanceLost + meldt zich (K8a)', async () => {
  reset();
  store.setState((s) => { s.ui.notifications = []; });
  const id = seedTask('Met MSP-sturing', 5);
  seedTimephasedWindow(id);
  const res = await call('task.update', { updates: [{ id, fields: { duration: 9 } }] });
  okData(res);
  assertEq(taskById(id)!.timephasedFinishFloor, undefined, 'opzet: het venster is écht gewist');
  assert(res.ok && res.envelope.timephasedGuidanceLost === 1,
    `envelope.timephasedGuidanceLost === 1 (kreeg: ${res.ok ? res.envelope.timephasedGuidanceLost : 'n/a'})`);
  assertEq(store.getState().ui.notifications.length, 1, 'de K8a-melding verschijnt óók (P1: de gate was vers)');
  assertEq(store.getState().ui.notifications[0]?.messageKey, 'notifications.mppTimephasedSteeringLost', 'met de juiste sleutel');
});

test('update_tasks: een duur-wijziging ZONDER sturing draagt het veld NIET en meldt niets', async () => {
  reset();
  store.setState((s) => { s.ui.notifications = []; });
  const id = seedTask('Zonder MSP-sturing', 5);
  const res = await call('task.update', { updates: [{ id, fields: { duration: 9 } }] });
  okData(res);
  assert(res.ok && res.envelope.timephasedGuidanceLost === undefined,
    `envelope.timephasedGuidanceLost blijft afwezig (kreeg: ${res.ok ? res.envelope.timephasedGuidanceLost : 'n/a'})`);
  assertEq(store.getState().ui.notifications.length, 0, 'geen K8a-melding zonder een écht verlies');
});

test('runCommands: een task.update die sturing loslaat draagt timephasedGuidanceLost mee', async () => {
  reset();
  store.setState((s) => { s.ui.notifications = []; });
  const id = seedTask('Batch-MSP-sturing', 5);
  seedTimephasedWindow(id);
  const res = await runCommands([
    { command: 'task.update', params: { updates: [{ id, fields: { duration: 11 } }] } },
  ], makeCtx());
  assertEq(res.results.map((r) => r.ok), [true], `de opdracht liep: ${res.error}`);
  const envelope = res.results[0].envelope;
  assertEq(envelope?.timephasedGuidanceLost, 1, 'envelope.timephasedGuidanceLost === 1 via runCommands');
  assertEq(store.getState().ui.notifications.length, 1, 'de K8a-melding verschijnt ook via runCommands');
});

test('een tweede sturingsverlies op hetzelfde document draagt het envelopveld WEER, ook al blijft de K8a-melding stil', async () => {
  const id2 = seedTask('Nog een MSP-sturing', 5);
  seedTimephasedWindow(id2);
  const res = await call('task.update', { updates: [{ id: id2, fields: { duration: 6 } }] });
  okData(res);
  assert(res.ok && res.envelope.timephasedGuidanceLost === 1,
    `envelope.timephasedGuidanceLost draagt WEER mee, ongeacht de meldings-gate (kreeg: ${res.ok ? res.envelope.timephasedGuidanceLost : 'n/a'})`);
  assertEq(store.getState().ui.notifications.length, 1, 'maar de K8a-melding zelf blijft op 1 staan (eenmalig per document per sessie)');
});

await run();
