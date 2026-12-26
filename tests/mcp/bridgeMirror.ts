import { startHttpTransport } from '../../headless/mcp-server/src/node/http';
import type { CommandContext } from '@/commands/command';
import type { McpSessionTable } from '@/services/mcp/requestHandler';

export interface BridgeMirrorOptions {
  token: string;
  buildContext: () => CommandContext;
  handleMessage: (body: string, ctx: CommandContext) => Promise<string>;
  port?: number;
  sessions?: McpSessionTable;
}

export interface BridgeMirror {
  url: string;
  port: number;
  close: () => Promise<void>;
  restart: () => void;
}

export async function startBridgeMirror(opts: BridgeMirrorOptions): Promise<BridgeMirror> {
  return startHttpTransport({ ...opts, host: '127.0.0.1', port: opts.port ?? 0 });
}
