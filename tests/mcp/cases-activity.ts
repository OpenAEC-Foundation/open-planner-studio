const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
  setItem: (k: string, v: string) => { backing.set(k, v); },
  removeItem: (k: string) => { backing.delete(k); },
};

import { activityFieldText } from '@/i18n/activityFieldText';
import { test, assert, assertEq, run } from './harness';
import type { ActivityEntry } from '@/services/mcp/contracts';
import {
  record,
  getEntries,
  clear,
  subscribe,
  capField,
  MAX_ENTRIES,
  FIELD_CAP,
  TRUNCATE_MARKER,
} from '@/services/mcp/activityLog';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import { createRequestHandler, buildMcpContext } from '@/services/mcp/server';

function mkEntry(over: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    ts: Date.now(),
    tool: 'planner_stub',
    summary: 'planner_stub',
    durationMs: 1,
    ok: true,
    argsJson: '{}',
    resultJson: '{}',
    ...over,
  };
}

test('record voegt één entry toe met alle velden intact', () => {
  clear();
  const e = mkEntry({ tool: 'task.add', summary: 'task.add: 42 tasks', durationMs: 12, ok: true, argsJson: '{"tasks":[]}', resultJson: '{"ok":true}' });
  record(e);
  const list = getEntries();
  assertEq(list.length, 1, 'precies één entry na één record');
  const got = list[0];
  assertEq(got.tool, 'task.add', 'tool bewaard');
  assertEq(got.summary, 'task.add: 42 tasks', 'summary bewaard');
  assertEq(got.durationMs, 12, 'duur bewaard');
  assertEq(got.ok, true, 'ok bewaard');
  assertEq(got.argsJson, '{"tasks":[]}', 'argsJson bewaard');
  assertEq(got.resultJson, '{"ok":true}', 'resultJson bewaard');
});

test('record bewaart de fout-tak (ok:false + error)', () => {
  clear();
  record(mkEntry({ ok: false, error: '-32602: Invalid params' }));
  const got = getEntries()[0];
  assertEq(got.ok, false, 'ok:false bewaard');
  assertEq(got.error, '-32602: Invalid params', 'error-string bewaard');
});

test('ring-buffer capt op 500: de 501e verdringt de oudste', () => {
  clear();
  assertEq(MAX_ENTRIES, 500, 'cap is 500 (spec)');
  for (let i = 0; i <= MAX_ENTRIES; i++) {
    record(mkEntry({ tool: `t${i}`, summary: `t${i}` }));
  }
  const list = getEntries();
  assertEq(list.length, MAX_ENTRIES, 'buffer blijft op 500 gecapt');
  assertEq(list[0].tool, 't1', 'de oudste (t0) is verdrongen; nu begint het bij t1');
  assertEq(list[list.length - 1].tool, `t${MAX_ENTRIES}`, 'de nieuwste (t500) staat achteraan');
});

test('subscribe vuurt bij record met de nieuwe snapshot, en unsubscribe stopt het', () => {
  clear();
  let fires = 0;
  let lastLen = -1;
  const unsub = subscribe((entries) => { fires++; lastLen = entries.length; });
  record(mkEntry());
  assertEq(fires, 1, 'subscriber vuurde één keer na één record');
  assertEq(lastLen, 1, 'de snapshot bevatte de nieuwe entry');
  unsub();
  record(mkEntry());
  assertEq(fires, 1, 'na unsubscribe vuurt de subscriber niet meer');
});

test('clear leegt de buffer en notificeert', () => {
  clear();
  record(mkEntry());
  record(mkEntry());
  assertEq(getEntries().length, 2, 'twee entries vóór clear');
  let notified = false;
  const unsub = subscribe(() => { notified = true; });
  clear();
  assertEq(getEntries().length, 0, 'leeg na clear');
  assert(notified, 'clear notificeert de subscribers');
  unsub();
});

test('capField kapt >20 kB af met de marker en is idempotent', () => {
  const big = 'x'.repeat(FIELD_CAP + 5000);
  const cut = capField(big);
  assert(cut.endsWith(TRUNCATE_MARKER), 'afgekapt veld eindigt op de marker');
  assertEq(cut.length, FIELD_CAP + TRUNCATE_MARKER.length, 'lengte = CAP + marker');
  assertEq(capField(cut), cut, 'dubbel afkappen verandert niets (idempotent)');
  const small = 'y'.repeat(10);
  assertEq(capField(small), small, 'klein veld blijft onaangeroerd');
  assertEq(activityFieldText(cut, '… afgekapt'), 'x'.repeat(FIELD_CAP) + '… afgekapt', 'UI vertaalt alleen de afkapmarker');
  assertEq(activityFieldText('inhoud … truncated', '… afgekapt'), 'inhoud … truncated', 'korte technische inhoud blijft letterlijk');
});

test('record kapt een >20 kB argsJson defensief af (laatste linie)', () => {
  clear();
  const big = JSON.stringify({ blob: 'x'.repeat(FIELD_CAP + 5000) });
  record(mkEntry({ argsJson: big }));
  const got = getEntries()[0];
  assert(got.argsJson.endsWith(TRUNCATE_MARKER), 'record kapt argsJson af als de wiring het niet deed');
  assert(got.argsJson.length <= FIELD_CAP + TRUNCATE_MARKER.length, 'argsJson binnen de cap');
});

async function sessionHandler(): Promise<(payload: { id: number; body: string }) => Promise<void>> {
  const handler = createRequestHandler({
    emit: () => { },
    buildContext: buildMcpContext,
    handleMessage: handleMcpMessage,
    newSessionId: () => 'sessie-activiteit',
  });
  await handler({ id: 1, body: JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: {} }) });
  clear();
  return (payload) => handler({ ...payload, sessionId: 'sessie-activiteit' });
}

function runBody(id: number, commands: unknown[]): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands } } });
}

test('wiring: een run van één command legt één entry met de toolnaam, het command, ok en duur ≥ 0', async () => {
  clear();
  const handler = await sessionHandler();
  await handler({ id: 88, body: runBody(5, [{ command: 'task.list', params: { limit: 3 } }]) });

  const list = getEntries();
  assertEq(list.length, 1, 'precies één entry na één tools/call');
  const got = list[0];
  assertEq(got.tool, RUN_TOOL, 'de toolnaam komt uit params.name');
  assertEq(got.summary, `${RUN_TOOL}: task.list`, 'de samenvatting noemt het command');
  assertEq(got.ok, true, 'het command lukte ⇒ ok:true');
  assert(got.durationMs >= 0, `duur moet ≥ 0 zijn, kreeg ${got.durationMs}`);
  assert(got.argsJson.includes('"task.list"'), 'argsJson bevat de doorgegeven commands');
  assertEq(got.substeps, undefined, 'één command krijgt geen substappen');
});

test('wiring: een run van meer commands noemt maximaal vier ids en krijgt een substap per command', async () => {
  clear();
  const handler = await sessionHandler();
  await handler({ id: 89, body: runBody(6, [
    { command: 'project.get' },
    { command: 'task.list', params: { limit: 1 } },
    { command: 'project.get' },
    { command: 'calendar.list' },
    { command: 'resource.list' },
    { command: 'task.get', params: { taskId: 'bestaat-niet' } },
    { command: 'baseline.list' },
  ]) });

  const got = getEntries()[0];
  assertEq(got.summary, `${RUN_TOOL}: project.get, task.list, calendar.list, resource.list +2`, 'ids zonder dubbelen, na vier geteld');
  assertEq(got.ok, false, 'de run faalde op command 6');
  const steps = got.substeps ?? [];
  assertEq(steps.map((step) => [step.tool, step.ok]), [
    ['project.get', true], ['task.list', true], ['project.get', true], ['calendar.list', true],
    ['resource.list', true], ['task.get', false], ['baseline.list', false],
  ], 'een substap per command met zijn uitkomst');
  assertEq(steps[1].summary, 'task.list: limit', 'een substap vat zijn params samen');
  assert(typeof steps[5].error === 'string' && steps[5].error.length > 0, 'het falende command draagt zijn fout');
  assertEq(steps[6].error, 'not run', 'een command na de fout is niet uitgevoerd');
});

test('wiring: een notificatie (lege respons-body) wordt NIET gelogd', async () => {
  clear();
  const handler = await sessionHandler();
  const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
  await handler({ id: 3, body: note });
  assertEq(getEntries().length, 0, 'een notificatie levert geen activiteitsregel op');
});

test('wiring: een onbekende tool ⇒ entry met ok:false', async () => {
  clear();
  const handler = await sessionHandler();
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'planner_does_not_exist', arguments: {} },
  });
  await handler({ id: 91, body });
  const got = getEntries()[0];
  assert(got != null, 'er is een entry gelogd voor de mislukte aanroep');
  assertEq(got.ok, false, 'een onbekende tool ⇒ ok:false in het log');
});

test('wiring: een >20 kB arg wordt afgekapt met de marker', async () => {
  clear();
  const handler = await sessionHandler();
  await handler({ id: 70, body: runBody(7, [{ command: 'project.update', params: { description: 'x'.repeat(FIELD_CAP + 8000) } }]) });
  const got = getEntries()[0];
  assert(got.argsJson.endsWith(TRUNCATE_MARKER), 'de te grote argsJson is afgekapt met de marker');
  assert(got.argsJson.length <= FIELD_CAP + TRUNCATE_MARKER.length, 'argsJson binnen de cap');
});

test('wiring: vaste foutmarkeringen hebben taalonafhankelijke soorten', async () => {
  for (const [response, errorKind] of [['invalid', 'unparseableResponse'], ['{"error":{}}', 'error']] as const) {
    clear();
    const handler = createRequestHandler({
      emit: () => {}, buildContext: buildMcpContext,
      handleMessage: async (body, ctx) => body.includes('"initialize"') ? handleMcpMessage(body, ctx) : response,
      newSessionId: () => 'sessie-markering',
    });
    await handler({ id: 0, body: JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: {} }) });
    clear();
    await handler({ id: 1, body: '{invalid', sessionId: 'sessie-markering' });
    const entry = getEntries()[0];
    assertEq(entry?.summaryKind, 'unparseableRequest', 'requestsoort voor de UI');
    assertEq(entry?.errorKind, errorKind, 'antwoordsoort voor de UI');
  }
});

await run();
