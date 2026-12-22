import {
  appStoreContext,
  makeMcpContext,
  useAppStore,
  test,
  assert,
  assertEq,
  run,
} from './harness';
import { createAppStoreContext, type AppStoreContext } from '@/state/appStore';
import { capturePayload } from '@/state/documentContract';
import type { CommandContext, CommandResult } from '@/commands/command';
import { execute } from '@/commands/execute';
import { runCommands } from '@/commands/runCommands';
import { fileToolDeps, type McpFileFs } from '@/commands/files';

interface Fixture {
  A: AppStoreContext;
  B: AppStoreContext;
  ctxB: CommandContext;
  aBefore: string;
}

function plainState(app: AppStoreContext): string {
  const state = app.store.getState();
  return JSON.stringify({
    document: capturePayload(state),
    historyEvents: state.historyEvents,
    nextHistorySequence: state.nextHistorySequence,
    selectedTaskIds: state.selectedTaskIds,
    notifications: state.ui.notifications,
  });
}

function fixture(label: string): Fixture {
  useAppStore.getState().newProject();
  const A = appStoreContext;
  A.store.getState().setProject({ name: `Context A ${label}` });
  A.store.getState().ensureProjectCalendarInLibrary();

  const B = createAppStoreContext();
  B.store.getState().setProject({ name: `Context B ${label}` });
  B.store.getState().ensureProjectCalendarInLibrary();
  const ctxB = makeMcpContext(B, {
    expectedDocId: B.store.getState().activeDocumentId,
    ensureBackup: async () => null,
  });
  return { A, B, ctxB, aBefore: plainState(A) };
}

function call(id: string, params: unknown, ctx: CommandContext): Promise<CommandResult> {
  return execute(id, params, ctx);
}

function assertAUnchanged(f: Fixture, message: string): void {
  assertEq(plainState(f.A), f.aBefore, message);
}

test('readCommands en baselineCommands lezen response en envelop uit B; A blijft exact gelijk', async () => {
  const f = fixture('read');
  f.B.store.getState().runCPM();
  f.B.store.getState().saveBaseline('Baseline B');

  const info = await call('project.get', {}, f.ctxB);
  const baselines = await call('baseline.list', {}, f.ctxB);

  assert(info.ok && (info.data as { project: { name: string } }).project.name === 'Context B read',
    'project-info hoort de projectnaam uit B te lezen');
  assert(info.ok && info.envelope.documentTitle === 'Context B read',
    'de read-envelop hoort B te beschrijven');
  assert(baselines.ok && (baselines.data as { baselines: Array<{ name: string }> }).baselines[0]?.name === 'Baseline B',
    'baseline-list hoort de baseline uit B te lezen');
  assertAUnchanged(f, 'readclusters mogen A niet wijzigen');
});

test('taskCommands muteert uitsluitend B', async () => {
  const f = fixture('tasks');
  const result = await call('task.add', {
    tasks: [{ tempId: 'tmp-context-b', name: 'Taak in B', duration: 2 }],
  }, f.ctxB);

  assert(result.ok && f.B.store.getState().tasks.some((task) => task.name === 'Taak in B'),
    'task.add hoort de taak in B te maken');
  assertAUnchanged(f, 'taskCommands mag A niet wijzigen');
});

test('dependencyCommands leest en muteert uitsluitend B', async () => {
  const f = fixture('dependencies');
  const pred = f.B.store.getState().addTask({ name: 'B voorganger' });
  const succ = f.B.store.getState().addTask({ name: 'B opvolger' });
  const seqId = f.B.store.getState().addSequence({
    predecessorId: pred,
    successorId: succ,
    type: 'FINISH_START',
    lagDays: 0,
  });
  f.aBefore = plainState(f.A);

  const result = await call('dependency.update', {
    updates: [{ seqId, lag: 2 }],
  }, f.ctxB);

  assert(result.ok && f.B.store.getState().sequences.find((seq) => seq.id === seqId)?.lagDays === 2,
    'dependency.update hoort alleen B\'s relatie te wijzigen');
  assertAUnchanged(f, 'dependencyCommands mag A niet wijzigen');
});

test('resourceCommands muteert uitsluitend B', async () => {
  const f = fixture('resources');
  const result = await call('resource.edit', {
    actions: [{ action: 'create', tempId: 'tmp-resource-b', name: 'Resource B', type: 'LABOR', maxUnits: 1 }],
  }, f.ctxB);

  assert(result.ok && f.B.store.getState().resources.some((resource) => resource.name === 'Resource B'),
    'resource.edit hoort de resource in B te maken');
  assertAUnchanged(f, 'resourceCommands mag A niet wijzigen');
});

test('calendarAndProjectCommands muteert uitsluitend B', async () => {
  const f = fixture('project');
  const result = await call('project.update', {
    description: 'Beschrijving alleen in B',
  }, f.ctxB);

  assert(result.ok && f.B.store.getState().project.description === 'Beschrijving alleen in B',
    'project.update hoort B te wijzigen');
  assertAUnchanged(f, 'calendarAndProjectCommands mag A niet wijzigen');
});

test('baselineCommands muteert uitsluitend B', async () => {
  const f = fixture('baseline-mutate');
  f.B.store.getState().runCPM();
  const baselineId = f.B.store.getState().saveBaseline('Oude B-baseline');
  f.aBefore = plainState(f.A);

  const result = await call('baseline.rename', {
    baselineId,
    name: 'Nieuwe B-baseline',
  }, f.ctxB);

  assert(result.ok && f.B.store.getState().baselines.find((baseline) => baseline.id === baselineId)?.name === 'Nieuwe B-baseline',
    'baseline.rename hoort B te wijzigen');
  assertAUnchanged(f, 'baselineCommands mag A niet wijzigen');
});

test('runCommands houdt commands, drafts en recompute uitsluitend in B', async () => {
  const f = fixture('batch');
  const result = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-batch-b', name: 'Batchtaak B' }] } },
    { command: 'project.update', params: { company: 'Bedrijf B' } },
  ], f.ctxB);

  assert(result.ok && f.B.store.getState().tasks.some((task) => task.name === 'Batchtaak B'),
    'de batchtaak hoort in B te staan');
  assert(result.ok && f.B.store.getState().project.company === 'Bedrijf B',
    'de batchprojectwijziging hoort in B te staan');
  assertAUnchanged(f, 'runCommands mag A niet wijzigen');
});

test('documentCommands leest en maakt documenten uitsluitend in B', async () => {
  const f = fixture('documents');
  const beforeCount = f.B.store.getState().documents.length;
  const listed = await call('document.list', {}, f.ctxB);
  const created = await call('file.new', {}, f.ctxB);

  assert(listed.ok && (listed.data as { documents: Array<{ title: string }> }).documents[0]?.title === 'Context B documents',
    'document.list hoort B te lezen');
  assert(created.ok && f.B.store.getState().documents.length === beforeCount + 1,
    'file.new hoort een document in B te maken');
  assertAUnchanged(f, 'documentCommands mag A niet wijzigen');
});

test('fileCommands exporteert de IFC-state uit B en laat A exact gelijk', async () => {
  const f = fixture('bestand');
  f.B.store.getState().addTask({ name: 'Bestandstaak B' });
  f.B.store.getState().runCPM();
  f.aBefore = plainState(f.A);
  let written = '';
  const fakeFs: McpFileFs = {
    homeDir: async () => '/home/test',
    exists: async () => false,
    stat: async () => { throw new Error('Deze export zonder schemavraag vraagt geen identiteit op'); },
    writeTextFile: async (_path, content) => { written = content; },
    readTextFile: async () => '',
    readFile: async () => new Uint8Array(),
    scanTarget: async () => null,
  };
  const previousGetFs = fileToolDeps.getFs;
  fileToolDeps.getFs = async () => fakeFs;
  try {
    const result = await call('file.export', {
      path: '/home/test/context-b.ifc',
    }, f.ctxB);
    assert(result.ok, 'file.export hoort met de fake fs te slagen');
    assert(written.includes('Context B bestand') && written.includes('Bestandstaak B'),
      'de geschreven IFC hoort project en taak uit B te bevatten');
    assert(!written.includes('Context A bestand'), 'de geschreven IFC mag geen projectdata uit A bevatten');
  } finally {
    fileToolDeps.getFs = previousGetFs;
  }
  assertAUnchanged(f, 'fileCommands mag A niet wijzigen');
});

await run();
