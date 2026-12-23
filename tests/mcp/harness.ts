(globalThis as any).document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  documentElement: { dir: 'ltr', lang: 'nl', setAttribute() {}, style: {} },
};

import { appStoreContext, useAppStore, type AppStoreContext } from '@/state/appStore';
import { mcpTransactions } from '@/state/mcpTransaction';
import { createMcpTransactions } from '@/state/runtime/createMcpTransactions';
import type { CommandContext, CommandResult } from '@/commands/command';
import { execute } from '@/commands/execute';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
export { appStoreContext, useAppStore };

export type CommandContextOverrides = Partial<Omit<CommandContext, 'app' | 'transactions'>>;

export function makeMcpContext(
  app: AppStoreContext = appStoreContext,
  overrides: CommandContextOverrides = {},
): CommandContext {
  return {
    by: 'assistant',
    app,
    transactions: app === appStoreContext ? mcpTransactions : createMcpTransactions(app),
    connectionMode: 'app',
    expectedDocId: null,
    paused: false,
    readOnly: false,
    ensureBackup: async () => null,
    markDuplicateBorn: () => {},
    ...overrides,
  };
}

export function command(id: string, params: unknown = {}, ctx: CommandContext = makeMcpContext()): Promise<CommandResult> {
  return execute(id, params, ctx);
}

let rpcId = 0;

export async function rpcCommand(id: string, params: unknown = {}, ctx: CommandContext = makeMcpContext()): Promise<CommandResult> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: `rpc-${++rpcId}`, method: 'tools/call',
    params: { name: RUN_TOOL, arguments: { commands: [{ command: id, params }] } },
  }), ctx);
  const ran = (JSON.parse(raw) as { result: { structuredContent: { results: CommandResult[]; code?: string; error?: string } } })
    .result.structuredContent;
  const [result] = ran.results;
  if (result) return result;
  return { ok: false, code: ran.code, error: ran.error } as CommandResult;
}

interface RegisteredTest {
  name: string;
  fn: () => void | Promise<void>;
}
const registry: RegisteredTest[] = [];

export function test(name: string, fn: () => void | Promise<void>): void {
  registry.push({ name, fn });
}

export function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

export function assertEq(a: unknown, b: unknown, msg: string): void {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  if (sa !== sb) {
    throw new Error(`${msg}\n  verwacht: ${sb}\n  kreeg:    ${sa}`);
  }
}

export async function run(): Promise<void> {
  let failures = 0;
  for (const t of registry) {
    try {
      await t.fn();
      console.log(`  PASS  ${t.name}`);
    } catch (e) {
      failures++;
      const err = e instanceof Error ? e.message : String(e);
      console.log(`  FAIL  ${t.name}: ${err}`);
    }
  }
  if (failures > 0) {
    console.log(`  ${failures}/${registry.length} test(s) gefaald`);
    process.exit(1);
  }
}
