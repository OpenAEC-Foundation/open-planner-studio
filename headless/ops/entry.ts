import { runCommands, type CommandsRan, type RanCommand } from '@/commands/runCommands';
import { mcpDocumentTitle } from '@/commands/runtime';
import type { AgentFolders } from '@/services/agents/agentChoice';
import { createHeadlessHost, type HeadlessHost, type HostOptions } from '../mcp-server/src/host';
import type { HeadlessPlatform } from '../mcp-server/src/platform';
import { commandsOutput } from '../mcp-server/src/commandsCli';
import { opsPlatform } from './platform';
import { createKeeper, type Continued, type KeptDocument } from './kept';

const HAND_OVER_NOT_YET = 'Handing documents over to the app is not available yet.';

export interface FrontDocument { documentId: string; title: string; path: string | null; isDirty: boolean }

export interface SavedDocument { documentId: string; title: string; ok: boolean; error?: string; notices?: unknown }

export interface Refused { ok: false; error: string }

export interface Ops {
  init(platform: HeadlessPlatform, options?: Partial<HostOptions>): Promise<void>;
  execute(id: string, params?: unknown): Promise<RanCommand>;
  front(): FrontDocument;
  kept(): Promise<(KeptDocument | null)[]>;
  continue(doc: unknown): Promise<Continued>;
  gave(taken: unknown): Refused;
  saveAll(): Promise<SavedDocument[]>;
  allow(folders: AgentFolders): Promise<AgentFolders>;
}

function firstResult(id: string, ran: CommandsRan): RanCommand {
  return ran.results[0] ?? { ok: false, command: id, code: ran.code ?? 'VALIDATION', error: ran.error ?? `${id} did not run.` };
}

let host: HeadlessHost | null = null;
let keeper: ReturnType<typeof createKeeper> | null = null;

function started(): HeadlessHost {
  if (host === null) throw new Error('ops.init(platform) has not run yet.');
  return host;
}

async function run(id: string, params: unknown): Promise<RanCommand> {
  const ctx = await started().chosenContext();
  return firstResult(id, await runCommands([{ command: id, params }], ctx));
}

async function openPath(path: string): Promise<Continued> {
  const s = started().app.store.getState();
  const there = s.getOpenDocumentPayloads().find(({ payload }) => payload.filePath === path);
  const ran = there ? await run('document.switch', { documentId: there.id }) : await run('file.open', { path });
  if (!ran.ok) return { ok: false, error: ran.error };
  const front = ops.front();
  return { ok: true, documentId: front.documentId, title: front.title };
}

function keeping(): ReturnType<typeof createKeeper> {
  return keeper ??= createKeeper(started().app, openPath);
}

const ops: Ops = {
  async init(platform, options = {}) {
    host = await createHeadlessHost(platform, { root: null, backup: false, readOnly: false, ...options });
  },
  execute: (id, params = {}) => run(id, params),
  front() {
    const s = started().app.store.getState();
    const info = s.getOpenDocuments().find((doc) => doc.id === s.activeDocumentId);
    return { documentId: s.activeDocumentId, title: mcpDocumentTitle(info), path: s.filePath, isDirty: info?.isDirty ?? false };
  },
  kept: () => keeping().kept(),
  continue: (doc) => keeping().continue(doc),
  gave: () => ({ ok: false, error: HAND_OVER_NOT_YET }),
  async saveAll() {
    const running = started();
    const state = () => running.app.store.getState();
    const back = state().activeDocumentId;
    const saved: SavedDocument[] = [];
    for (const doc of state().getOpenDocuments().filter((open) => open.isDirty)) {
      const ran = await runCommands([
        { command: 'document.switch', params: { documentId: doc.id } },
        { command: 'file.save', params: {} },
      ], await running.chosenContext());
      const notices = (ran.results[1]?.data as { notices?: unknown } | undefined)?.notices;
      saved.push({
        documentId: doc.id, title: mcpDocumentTitle(doc), ok: ran.ok,
        ...(ran.error === undefined ? {} : { error: ran.error }), ...(notices === undefined ? {} : { notices }),
      });
    }
    if (state().activeDocumentId !== back && state().documents.some((doc) => doc.id === back)) {
      await runCommands([{ command: 'document.switch', params: { documentId: back } }], await running.chosenContext());
    }
    return saved;
  },
  allow: (folders) => started().allow(folders),
};

export const commandsJson = (): string => commandsOutput(['--json']).text;

Object.assign(globalThis, { ops, opsPlatform });
