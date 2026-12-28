import type { CommandContext } from '@/commands/command';
import { agentFolders, agentRefusal, type AgentChoice, type AgentSettings } from './agentChoice';

export interface AgentHost {
  choice(): Promise<AgentChoice>;
  documents(): Promise<string>;
  save?(settings: AgentSettings): Promise<void>;
}

let installed: AgentHost | null = null;
const listeners = new Set<() => void>();

export function onAgentSettingsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function agentSettingsChanged(): void {
  for (const listener of listeners) listener();
}

export function installAgentHost(host: AgentHost | null): void {
  installed = host;
}

export function agentHost(): AgentHost | null {
  return installed;
}

export function chosen(ctx: CommandContext, folders: CommandContext['folders'], refusal: string | null): CommandContext {
  if (folders === undefined) delete ctx.folders;
  else ctx.folders = folders;
  if (refusal === null) delete ctx.refusal;
  else ctx.refusal = refusal;
  return ctx;
}

export async function withAgentChoice(ctx: CommandContext, host: AgentHost | null = installed): Promise<CommandContext> {
  if (!host) return ctx;
  const choice = await host.choice();
  return chosen(ctx, agentFolders(choice.settings, await host.documents()), agentRefusal(choice));
}
