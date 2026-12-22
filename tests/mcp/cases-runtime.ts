import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import {
  buildEnvelope, runRead, runEdit, bindExpectedDoc,
  changeGuards, driftGuard, commandError, CommandError,
  mcpDocumentTitle, MCP_UNTITLED_TITLE,
} from '@/commands/runtime';
import type { MutationOutcome } from '@/commands/runtime';
import type { CommandContext } from '@/commands/command';
import { draft } from '@/state/mcpTransaction';
import { createSnapshot } from '@/state/snapshot';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    ...over,
  });
}

function resetFlags(): void {
  store.setState((s) => {
    s.ui.showNewProjectDialog = false;
    s.ui.aiPaused = false;
    s.ui.aiReadOnly = false;
  });
}

const addTaskOutcome = (): MutationOutcome => ({ data: draft.addTask({ name: 'via-runtime' }) });

let tempIds = 0;
function addTaskCommand(ctx: CommandContext) {
  return command('task.add', { tasks: [{ tempId: `tmp-runtime-${++tempIds}`, name: 'via-execute' }] }, ctx);
}

test('buildEnvelope: alle contractvelden aanwezig en kloppend, geen backupCreated', () => {
  resetFlags();
  const env = buildEnvelope(makeCtx());
  const active = store.getState().getOpenDocuments().find((d) => d.isActive)!;
  assertEq(env.activeDocumentId, store.getState().activeDocumentId, 'activeDocumentId hoort het actieve doc-id te zijn');
  assertEq(env.documentTitle, mcpDocumentTitle(active), 'documentTitle hoort via de bestaande titel-afleiding te komen');
  assertEq(env.scheduleStale, store.getState().scheduleStale, 'scheduleStale hoort de top-level-vlag te spiegelen');
  assertEq(env.paused, false, 'paused hoort false te zijn in rusttoestand');
  assertEq(env.readOnly, false, 'readOnly hoort false te zijn in rusttoestand');
  assert(!('backupCreated' in env), 'backupCreated hoort te ontbreken zonder backup deze call');
});

test('buildEnvelope: naamloos document ⇒ Engelse terugvaltitel i.p.v. een lege string', () => {
  resetFlags();
  const before = store.getState().project.name;
  store.setState((s) => { s.project = { ...s.project, name: '' }; s.filePath = null; s.fileHandle = null; });
  const active = store.getState().getOpenDocuments().find((d) => d.isActive)!;
  assertEq(active.title, '', 'de STORE hoort naamloos als lege titel te blijven leveren');
  assertEq(buildEnvelope(makeCtx()).documentTitle, MCP_UNTITLED_TITLE, 'de envelop hoort de terugvaltitel te dragen');
  store.setState((s) => { s.project = { ...s.project, name: 'Kade 7' }; });
  assertEq(buildEnvelope(makeCtx()).documentTitle, 'Kade 7', 'met een naam hoort de echte projectnaam te komen');
  store.setState((s) => { s.project = { ...s.project, name: before }; });
});

test('mcpDocumentTitle: volgnummer onderscheidt meerdere naamloze documenten', () => {
  assertEq(mcpDocumentTitle({ id: 'a', title: '', isDirty: false, isActive: true }), MCP_UNTITLED_TITLE,
    'zonder volgnummer hoort de kale terugvaltitel te komen');
  assertEq(mcpDocumentTitle({ id: 'b', title: '', isDirty: false, isActive: false, untitledOrdinal: 2 }),
    `${MCP_UNTITLED_TITLE} (2)`, 'met volgnummer hoort dat achter de terugvaltitel te staan');
  assertEq(mcpDocumentTitle({ id: 'c', title: 'Kade 7', isDirty: false, isActive: false, untitledOrdinal: 3 }),
    'Kade 7', 'een echte titel wint altijd van de terugval');
});

test('execute: lezen met een open dialoog ⇒ DIALOG_OPEN met de vlag-naam', async () => {
  resetFlags();
  store.setState((s) => { s.ui.showNewProjectDialog = true; });
  const res = await command('task.list', {}, makeCtx());
  resetFlags();
  assert(!res.ok, 'read hoort geweigerd te worden terwijl een dialoog open staat');
  if (res.ok) return;
  assertEq(res.code, 'DIALOG_OPEN', 'code hoort DIALOG_OPEN te zijn');
  assert(res.error.includes('showNewProjectDialog'), `fout hoort de vlag-naam te noemen, kreeg: ${res.error}`);
});

test('runEdit: open dialoog ⇒ DIALOG_OPEN met de vlag-naam', async () => {
  resetFlags();
  store.setState((s) => { s.ui.showNewProjectDialog = true; });
  const res = runEdit(makeCtx(), addTaskOutcome);
  resetFlags();
  assert(!res.ok, 'mutate hoort geweigerd te worden terwijl een dialoog open staat');
  if (res.ok) return;
  assertEq(res.code, 'DIALOG_OPEN', 'code hoort DIALOG_OPEN te zijn');
  assert(res.error.includes('showNewProjectDialog'), `fout hoort de vlag-naam te noemen, kreeg: ${res.error}`);
});

test('paused: read werkt (paused-vlag in envelop), mutate ⇒ PAUSED', async () => {
  resetFlags();
  store.setState((s) => { s.ui.aiPaused = true; });
  const readRes = runRead(makeCtx({ paused: true }), (s) => s.tasks.length);
  assert(readRes.ok, 'read hoort door te mogen terwijl gepauzeerd');
  if (readRes.ok) assertEq(readRes.envelope.paused, true, 'de envelop hoort paused:true te tonen');

  const mutRes = runEdit(makeCtx({ paused: true }), addTaskOutcome);
  resetFlags();
  assert(!mutRes.ok, 'mutate hoort geweigerd te worden terwijl gepauzeerd');
  if (!mutRes.ok) assertEq(mutRes.code, 'PAUSED', 'code hoort PAUSED te zijn');
});

test('readOnly: read werkt (readOnly-vlag in envelop), mutate ⇒ READ_ONLY', async () => {
  resetFlags();
  store.setState((s) => { s.ui.aiReadOnly = true; });
  const readRes = runRead(makeCtx({ readOnly: true }), (s) => s.tasks.length);
  assert(readRes.ok, 'read hoort door te mogen in alleen-lezen-modus');
  if (readRes.ok) assertEq(readRes.envelope.readOnly, true, 'de envelop hoort readOnly:true te tonen');

  const mutRes = runEdit(makeCtx({ readOnly: true }), addTaskOutcome);
  resetFlags();
  assert(!mutRes.ok, 'mutate hoort geweigerd te worden in alleen-lezen-modus');
  if (!mutRes.ok) assertEq(mutRes.code, 'READ_ONLY', 'code hoort READ_ONLY te zijn');
});

test('runEdit: eerste mutatie met expectedDocId null bindt het anker', async () => {
  resetFlags();
  const ctx = makeCtx();
  assertEq(ctx.expectedDocId, null, 'voorwaarde: het anker start ongebonden');
  const res = runEdit(ctx, addTaskOutcome);
  assert(res.ok, 'de mutatie hoort te slagen');
  assertEq(ctx.expectedDocId, store.getState().activeDocumentId, 'het anker hoort nu op het actieve doc-id te staan');
});

test('bindExpectedDoc: verzet het anker naar het actieve doc-id', () => {
  resetFlags();
  const ctx = makeCtx({ expectedDocId: 'een-oud-verlopen-id' });
  bindExpectedDoc(ctx);
  assertEq(ctx.expectedDocId, store.getState().activeDocumentId, 'bindExpectedDoc hoort het anker op het actieve doc te zetten');
});

test('execute: backup-hook geeft pad ⇒ backupCreated precies één keer', async () => {
  resetFlags();
  let calls = 0;
  const ctx = makeCtx({
    ensureBackup: async () => { calls++; return '/appdata/ai-backups/doc/proj-123.ifc'; },
  });
  const res = await addTaskCommand(ctx);
  assert(res.ok, 'de mutatie hoort te slagen');
  if (res.ok) assertEq(res.envelope.backupCreated, '/appdata/ai-backups/doc/proj-123.ifc', 'het backup-pad hoort in de envelop te staan');
  assertEq(calls, 1, 'de backup-hook hoort precies één keer aangeroepen te zijn');
});

test('execute: backup-hook rejectet ⇒ BACKUP_FAILED, store onaangeroerd', async () => {
  resetFlags();
  const beforeSnap = JSON.stringify(createSnapshot(store.getState()));
  const ctx = makeCtx({ ensureBackup: async () => { throw new Error('schijf vol'); } });
  const res = await addTaskCommand(ctx);
  assert(!res.ok, 'de mutatie hoort geweigerd te worden bij een mislukte backup');
  if (!res.ok) assertEq(res.code, 'BACKUP_FAILED', 'code hoort BACKUP_FAILED te zijn');
  assertEq(JSON.stringify(createSnapshot(store.getState())), beforeSnap, 'de store hoort byte-identiek te zijn (geen mutatie)');
});

test('runEdit: kring in de transactie ⇒ CYCLE-code, store teruggerold', async () => {
  resetFlags();
  const a = store.getState().addTask({ name: 'cyc-A' });
  const b = store.getState().addTask({ name: 'cyc-B' });
  store.getState().runCPM();
  const res = runEdit(makeCtx(), () => {
    draft.addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
    draft.addSequence({ predecessorId: b, successorId: a, type: 'FINISH_START', lagDays: 0 });
    return { data: null };
  });
  assert(!res.ok, 'de mutatie hoort te falen op de kringverwijzing');
  if (!res.ok) assertEq(res.code, 'CYCLE', 'een kringverwijzing hoort code CYCLE te krijgen');
  assertEq(store.getState().sequences.filter((s) => s.predecessorId === a || s.predecessorId === b).length, 0, 'de kring-relaties horen teruggerold te zijn');
});

test('runEdit: niet-kring-transactiefout ⇒ VALIDATION-code', async () => {
  resetFlags();
  const res = runEdit(makeCtx(), () => {
    draft.updateCalendar('onbestaand-kalender-id', { name: 'x' });
    return { data: null };
  });
  assert(!res.ok, 'de mutatie hoort te falen op de onbekende kalender');
  if (!res.ok) assertEq(res.code, 'VALIDATION', 'een niet-kring-fout hoort code VALIDATION te krijgen');
});

test('runEdit: een geweigerd item in de outcome draait de hele mutatie terug', async () => {
  resetFlags();
  const before = JSON.stringify(createSnapshot(store.getState()));
  const res = runEdit(makeCtx(), () => ({
    data: draft.addTask({ name: 'bulk' }),
    itemRejections: [{ id: 'weg-1', reason: 'onbekend' }],
  }));
  assert(!res.ok, 'één geweigerd item laat het hele command falen');
  if (!res.ok) {
    assertEq(res.code, 'VALIDATION', 'code');
    assertEq(res.error, 'Nothing was changed: an item was refused. weg-1: onbekend', 'de fout noemt item en reden');
  }
  assertEq(JSON.stringify(createSnapshot(store.getState())), before, 'de toegevoegde taak is teruggedraaid');
});

test('runEdit: user-switch ⇒ DOC_DRIFT met was-X-nu-Y', async () => {
  resetFlags();
  const ctx = makeCtx();
  const bind = runEdit(ctx, addTaskOutcome);
  assert(bind.ok, 'de eerste (ankerbindende) mutatie hoort te slagen');
  const srcDoc = ctx.expectedDocId!;

  store.getState().newDocument();
  const nowDoc = store.getState().activeDocumentId;
  assert(srcDoc !== nowDoc, 'voorwaarde: het actieve document is nu een ander');

  const res = runEdit(ctx, addTaskOutcome);
  assert(!res.ok, 'een mutatie na een user-switch hoort te falen op drift');
  if (!res.ok) {
    assertEq(res.code, 'DOC_DRIFT', 'code hoort DOC_DRIFT te zijn');
    assert(res.error.includes(srcDoc) && res.error.includes(nowDoc), `fout hoort beide id's te noemen, kreeg: ${res.error}`);
    assert(res.error.includes('document.switch'), 'fout hoort naar document.switch te verwijzen');
  }
});

for (const [label, flip, code] of [
  ['pauze', () => store.setState((s) => { s.ui.aiPaused = true; }), 'PAUSED'],
  ['alleen-lezen', () => store.setState((s) => { s.ui.aiReadOnly = true; }), 'READ_ONLY'],
  ['dialoog', () => store.setState((s) => { s.ui.showNewProjectDialog = true; }), 'DIALOG_OPEN'],
] as const) {
  test(`execute: ${label} aangezet tijdens backup-await ⇒ ${code}, geen mutatie`, async () => {
    resetFlags();
    const before = store.getState().tasks.length;
    const ctx = makeCtx({ ensureBackup: async () => { flip(); return null; } });
    const res = await addTaskCommand(ctx);
    assert(!res.ok, `${label} tijdens de await hoort de mutatie te weigeren`);
    if (!res.ok) assertEq(res.code, code, 'code');
    assertEq(store.getState().tasks.length, before, 'geen taak toegevoegd');
    resetFlags();
  });
}

test('execute: tabwissel tijdens backup-await ⇒ DOC_DRIFT, brondoc onaangeroerd', async () => {
  resetFlags();
  const srcDoc = store.getState().activeDocumentId;
  store.getState().addTask({ name: 'bron-taak' });
  const srcTasksBefore = JSON.stringify(store.getState().tasks);

  const ctx = makeCtx({
    expectedDocId: srcDoc,
    ensureBackup: async () => { store.getState().newDocument(); return null; },
  });
  const res = await addTaskCommand(ctx);

  assert(!res.ok, 'een tabwissel tijdens de backup-await hoort op drift te falen');
  if (!res.ok) {
    assertEq(res.code, 'DOC_DRIFT', 'code hoort DOC_DRIFT te zijn (drift-check draait ná de backup-await)');
    assert(res.error.includes(srcDoc), 'de fout hoort het bron-doc-id te noemen');
  }
  const srcPayload = store.getState().documents.find((d) => d.id === srcDoc)?.payload;
  assert(srcPayload != null, 'het brondocument hoort geparkeerd in de registry te staan');
  assertEq(JSON.stringify(srcPayload!.tasks), srcTasksBefore, 'de taken van het brondocument horen byte-identiek te zijn (geen mutatie)');
});

test('runEdit: succes-envelop toont post-mutatie scheduleStale én documenttitel', async () => {
  resetFlags();
  store.setState((s) => { s.scheduleStale = true; s.filePath = null; });
  const staleBefore = store.getState().scheduleStale;
  const titleBefore = store.getState().getOpenDocuments().find((d) => d.isActive)!.title;
  assert(staleBefore === true, 'voorwaarde: scheduleStale start op true');

  const res = runEdit(makeCtx(), () => {
    draft.setProject({ name: 'Post-mutatie Titel' });
    return { data: null };
  });

  assert(res.ok, 'de mutatie hoort te slagen');
  if (res.ok) {
    assertEq(res.envelope.scheduleStale, false, 'de eind-runCPM maakt de planning vers ⇒ envelop toont false (post), niet de pre-waarde true');
    assert(res.envelope.scheduleStale !== staleBefore, 'scheduleStale vóór ≠ ná');
    assertEq(res.envelope.documentTitle, 'Post-mutatie Titel', 'de envelop toont de post-mutatie projecttitel');
    assert(res.envelope.documentTitle !== titleBefore, 'documenttitel vóór ≠ ná');
  }
});

test('runEdit: CommandError in de handler ⇒ die exacte code, store teruggerold', async () => {
  resetFlags();
  const beforeSnap = JSON.stringify(createSnapshot(store.getState()));
  const res = runEdit(makeCtx(), () => {
    draft.addTask({ name: 'wordt-teruggerold' });
    throw new CommandError('NOT_FOUND', 'de doeltaak bestaat niet');
  });
  assert(!res.ok, 'de mutatie hoort te falen op de CommandError');
  if (!res.ok) {
    assertEq(res.code, 'NOT_FOUND', 'de expliciete CommandError-code hoort te winnen van de heuristiek');
    assert(res.error.includes('de doeltaak bestaat niet'), 'de boodschap van de CommandError hoort mee te komen');
  }
  assertEq(JSON.stringify(createSnapshot(store.getState())), beforeSnap, 'de store hoort schoon teruggerold te zijn (geen achtergebleven taak)');
});

test('changeGuards/driftGuard: paused ⇒ PAUSED; schoon ⇒ null + anker gebonden; drift ⇒ DOC_DRIFT', async () => {
  resetFlags();
  const pausedErr = changeGuards(makeCtx({ paused: true }));
  assert(pausedErr !== null && pausedErr.code === 'PAUSED', 'gepauzeerd hoort een PAUSED-fout te geven');

  const ctx = makeCtx();
  assertEq(changeGuards(ctx), null, 'zonder blokkade hoort changeGuards null te geven');
  assertEq(driftGuard(ctx), null, 'zonder wissel hoort driftGuard null te geven');
  assertEq(ctx.expectedDocId, store.getState().activeDocumentId, 'het anker hoort gebonden te zijn aan het actieve doc');

  store.getState().newDocument();
  const driftErr = driftGuard(ctx);
  assert(driftErr !== null && driftErr.code === 'DOC_DRIFT', 'na een user-switch hoort driftGuard DOC_DRIFT te geven');
});

for (const [label, flag] of [['gepauzeerd', 'aiPaused'], ['alleen-lezen', 'aiReadOnly']] as const) {
  test(`execute: de persoon wordt niet geweigerd terwijl de brug ${label} is`, async () => {
    resetFlags();
    store.setState((s) => { s.ui[flag] = true; });
    const before = store.getState().tasks.length;
    const res = await addTaskCommand(makeCtx({ by: 'person', paused: flag === 'aiPaused', readOnly: flag === 'aiReadOnly' }));
    resetFlags();
    assert(res.ok, `een wijziging door de persoon hoort te lukken, kreeg: ${res.ok ? '' : res.error}`);
    assertEq(store.getState().tasks.length, before + 1, 'de taak is toegevoegd');
  });
}

test('commandError: envelop-paused/readOnly worden uit ctx overschreven', () => {
  resetFlags();
  const err = commandError(makeCtx({ paused: true, readOnly: true }), 'SCOPE', 'buiten bereik');
  assert(!err.ok, 'commandError hoort een CommandErr te zijn');
  assertEq(err.code, 'SCOPE', 'de code hoort te kloppen');
  assert(err.envelope != null, 'de fout hoort een envelop te dragen');
  assertEq(err.envelope!.paused, true, 'envelop-paused hoort de ctx-waarde (true) te tonen, niet de live ui-waarde (false)');
  assertEq(err.envelope!.readOnly, true, 'envelop-readOnly hoort de ctx-waarde (true) te tonen');
});

await run();
