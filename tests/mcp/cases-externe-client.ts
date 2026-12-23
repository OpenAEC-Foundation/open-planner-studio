import { test, assertEq, run } from './harness';
import { createAppStoreContext } from '@/state/appStore';
import { buildMcpContext } from '@/services/mcp/server';
import {
  handleMcpMessage,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  DEFAULT_PROTOCOL_VERSION,
  MCP_INSTRUCTIONS,
} from '@/services/mcp/dispatcher';
import { COMMAND_TOOLS } from '@/services/mcp/commandTools';
import { startBridgeMirror } from './bridgeMirror';
import { externalClientChecks, type AppProbe } from './externalClient';

const app = createAppStoreContext();
app.store.getState().setProject({ name: 'Externe client' });
app.store.getState().ensureProjectCalendarInLibrary();
app.store.getState().addTask({ name: 'warmup' });
app.store.getState().undo();

const backupCalls: string[] = [];
const backup = {
  ensureBackup: async (docId: string) => { backupCalls.push(docId); return null; },
  markDuplicateBorn: () => {},
};

const TOKEN = 'a'.repeat(64);
const mirror = await startBridgeMirror({
  token: TOKEN,
  buildContext: () => buildMcpContext(app, undefined, backup),
  handleMessage: handleMcpMessage,
});

const probe: AppProbe = {
  taskCount: async () => app.store.getState().tasks.length,
  undo: async () => { app.store.getState().undo(); },
  setSafety: async (flags) => { app.store.getState().setUI(flags); },
  newDocument: async () => app.store.getState().newDocument(),
  closeDocument: async (id) => { app.store.getState().closeDocument(id); },
  switchDocument: async (id) => { app.store.getState().switchDocument(id); },
  restartBridge: async () => { mirror.restart(); },
};

let historyBefore = 0;
let backupsBefore = 0;
const checks = externalClientChecks(
  {
    url: mirror.url,
    token: TOKEN,
    probe,
    expected: {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
      instructions: MCP_INSTRUCTIONS,
      tools: COMMAND_TOOLS.map((t) => ({ name: t.name, annotations: t.annotations })),
    },
  },
  {
    beforeMutation: () => {
      historyBefore = app.store.getState().nextHistorySequence;
      backupsBefore = backupCalls.length;
    },
    afterWrite: () => {
      assertEq(app.store.getState().nextHistorySequence - historyBefore, 1, 'task.add = precies één undo-event');
      assertEq(backupCalls.slice(backupsBefore), [app.store.getState().activeDocumentId], 'één AI-backup van het actieve document vóór de wijziging');
    },
    afterRun: () => {
      assertEq(app.store.getState().nextHistorySequence - historyBefore, 1, 'twee opdrachten in één run = één undo-event');
      assertEq(backupCalls.length - backupsBefore, 2, 'een AI-backup per wijzigende opdracht');
    },
    afterRefusal: (label) => {
      assertEq(app.store.getState().nextHistorySequence, historyBefore, `${label}: geen undo-event na weigering`);
      assertEq(backupCalls.length, backupsBefore, `${label}: geen backup na weigering`);
    },
  },
);
for (const check of checks) test(`SDK-client: ${check.name}`, check.fn);

test('afsluiten', async () => {
  await mirror.close();
});

await run();
