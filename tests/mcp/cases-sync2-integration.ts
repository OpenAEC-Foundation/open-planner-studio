const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
  setItem: (k: string, v: string) => { backing.set(k, v); },
  removeItem: (k: string) => { backing.delete(k); },
};

import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { getCommand } from '@/commands/registry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import { createBackupService } from '@/services/mcp/backup';
import type { CommandContext } from '@/commands/command';
import type { CommandsRan } from '@/commands/runCommands';

const S = () => useAppStore.getState();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    ...over,
  });
}

async function runOverRpc(commands: { command: string; params?: unknown }[], ctx: CommandContext = makeCtx()): Promise<CommandsRan> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands } } }),
    ctx,
  );
  const resp = JSON.parse(raw);
  assert(resp.result !== undefined, `${RUN_TOOL} gaf een JSON-RPC-fout: ${raw.slice(0, 600)}`);
  return JSON.parse(resp.result.content[0].text) as CommandsRan;
}

test('add_dependencies/update_dependencies-descriptions beloven de HUIDIGE weigering, niet de oude', async () => {
  for (const name of ['dependency.add', 'dependency.update']) {
    const def = getCommand(name);
    assert(def !== undefined, `command '${name}' ontbreekt in de registry`);
    const desc = def!.description ?? '';
    assert(
      /ancestor/i.test(desc),
      `'${name}': description noemt de voorouder-weigering niet: ${desc}`,
    );
    assert(
      /summary task.{0,80}ALLOWED|ALLOWED.{0,80}summary task/i.test(desc),
      `'${name}': description zegt niet expliciet dat een verzameltaak-eindpunt is toegestaan: ${desc}`,
    );
    assert(
      !/(?<!ancestor )summary task[^.]{0,80}refused/i.test(desc),
      `'${name}': description belooft nog steeds dat een verzameltaak-eindpunt geweigerd wordt: ${desc}`,
    );
  }
});

test('een duplicate-born document slaat de auto-backup over', async () => {
  let writes = 0;
  const svc = createBackupService({
    getFs: async () => ({
      appDataDir: async () => '/app',
      join: async (...p: string[]) => p.join('/'),
      mkdir: async () => {},
      writeTextFile: async () => { writes += 1; },
      readDir: async () => [],
      remove: async () => {},
    }),
    getDoc: () => ({ projectName: 'Test', ifc: 'ISO-10303-21;' }),
    activeDocId: () => 'doc-dup',
    autoBackupEnabled: async () => true,
    now: () => 1_700_000_000_000,
  });

  await svc.ensureBackup('doc-normaal');
  assertEq(writes, 1, 'een gewoon document krijgt wél een auto-backup');

  svc.markDuplicateBorn('doc-dup');
  await svc.ensureBackup('doc-dup');
  assertEq(writes, 1, 'een duplicate-born document krijgt GEEN extra auto-backup');
});

test('spec-usecase 1: bestek → planning in één run (tasks + relaties + kalender + project)', async () => {
  S().newProject();
  const before = S().tasks.length;

  const ran = await runOverRpc([
    { command: 'project.update', params: { name: 'Bestek A', startDate: '2026-03-02' } },
    { command: 'calendar.update', params: { calendars: [{ id: 'cal-bouw', create: true, name: 'Bouwkalender', hoursPerDay: 8 }] } },
    {
      command: 'task.add',
      params: {
        tasks: [
          { tempId: 'tmp-fundering', name: 'Fundering', duration: 10 },
          { tempId: 'tmp-ruwbouw', name: 'Ruwbouw', duration: 20 },
        ],
      },
    },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: 'tmp-fundering', successorId: 'tmp-ruwbouw', type: 'FINISH_START' }] } },
  ]);

  assert(ran.ok === true, `de run gaf een fout terug: ${ran.error}`);
  assertEq(ran.results.map((r) => r.ok), [true, true, true, true], 'alle vier de commands zijn uitgevoerd');
  assertEq(S().project.name, 'Bestek A', 'project.update landde');
  assert(S().calendars.some((c) => c.name === 'Bouwkalender'), 'calendar.update landde');
  assertEq(S().tasks.length, before + 2, 'task.add landde');
  assertEq(S().sequences.length, 1, 'dependency.add landde');
  const fundering = S().tasks.find((t) => t.name === 'Fundering')!;
  const ruwbouw = S().tasks.find((t) => t.name === 'Ruwbouw')!;
  assertEq(S().sequences[0].predecessorId, fundering.id, 'de tempId van de voorganger is opgelost');
  assertEq(S().sequences[0].successorId, ruwbouw.id, 'de tempId van de opvolger is opgelost');
});

test('de overige wijzigende commands draaien in één run na elkaar', async () => {
  S().newProject();

  const prep = await runOverRpc([
    { command: 'project.update', params: { startDate: '2026-03-02' } },
    {
      command: 'task.add',
      params: {
        tasks: [
          { tempId: 'tmp-a', name: 'Taak A', duration: 5 },
          { tempId: 'tmp-b', name: 'Taak B', duration: 5 },
          { tempId: 'tmp-ouder', name: 'Fase', duration: 1 },
        ],
      },
    },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: 'tmp-a', successorId: 'tmp-b', type: 'FINISH_START' }] } },
  ]);
  assert(prep.ok === true, `de voorbereidende run slaagde niet: ${prep.error}`);

  const taskA = S().tasks.find((t) => t.name === 'Taak A')!;
  const taskB = S().tasks.find((t) => t.name === 'Taak B')!;
  const fase = S().tasks.find((t) => t.name === 'Fase')!;
  const seqId = S().sequences[0].id;
  const resourceId = S().resources[0]?.id;

  const commands: { command: string; params: unknown }[] = [
    { command: 'task.update', params: { updates: [{ id: taskA.id, fields: { name: 'Taak A (herzien)' } }] } },
    { command: 'task.move', params: { id: taskB.id, newParentId: fase.id } },
    { command: 'dependency.delete', params: { ids: [seqId] } },
    { command: 'resource.clearLeveling', params: {} },
    { command: 'resource.level', params: { constrainToFloat: true } },
    { command: 'project.move', params: { newStartDate: '2026-04-01' } },
    { command: 'task.delete', params: { ids: [taskA.id] } },
  ];
  if (resourceId) {
    commands.splice(3, 0, {
      command: 'assignment.edit',
      params: { actions: [{ action: 'add', taskId: taskB.id, resourceId, unitsPerDay: 1 }] },
    });
  }

  const ran = await runOverRpc(commands);
  assert(ran.ok === true, `de run faalde: ${ran.error}`);
  assertEq(ran.results.filter((r) => !r.ok).map((r) => r.command), [], 'alle commands zijn uitgevoerd');
  assertEq(S().sequences.length, 0, 'dependency.delete verwijderde de relatie');
  assertEq(S().project.startDate, '2026-04-01', 'project.move verschoof het project');
  assert(!S().tasks.some((t) => t.id === taskA.id), 'task.delete verwijderde Taak A');
});

test('een run met een onbekend command voert niets uit', async () => {
  S().newProject();
  const before = S().tasks.length;
  const ran = await runOverRpc([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-x', name: 'Wordt niet gemaakt', duration: 5 }] } },
    { command: 'task.bestaatNiet', params: {} },
  ]);
  assertEq(ran.ok, false, 'de run weigert');
  assertEq(ran.code, 'VALIDATION', 'code');
  assertEq(S().tasks.length, before, 'ook het eerste command is niet uitgevoerd');
});

test('een onbekende curve weigert het hele assignment.edit-command; er komt geen onbekende curve in de store', async () => {
  S().newProject();

  const addTask = (name: string): string => {
    const id = S().addTask({ name });
    const t = S().tasks.find((x) => x.id === id)!;
    S().updateTask(id, { time: { ...t.time, scheduleDuration: 5 } });
    return id;
  };
  const taskId = addTask('Curve-taak');
  const taskB = addTask('Curve-taak-B');
  const resourceId = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 2 });

  const ran = await runOverRpc([{
    command: 'assignment.edit',
    params: {
      actions: [
        { action: 'add', taskId, resourceId, unitsPerDay: 1, curve: 'bell' },
        { action: 'add', taskId: taskB, resourceId, unitsPerDay: 1, curve: 'BELL' },
      ],
    },
  }]);

  assertEq(ran.ok, false, 'het command wordt geweigerd');
  assertEq(ran.code, 'VALIDATION', 'code');
  assert(ran.error!.includes('actions[0].curve must be one of'), `de fout noemt de curve, kreeg ${ran.error}`);
  assertEq(S().assignments.length, 0, 'geen enkele toewijzing aangemaakt');
});

run();
