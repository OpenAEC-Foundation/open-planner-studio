import type { CommandContext } from '@/commands/command';
import { runAsOne, runCommands, runOne, type CommandCall, type RanAsOne, type RanCommand } from '@/commands/runCommands';
import { mcpDocumentTitle } from '@/commands/runtime';
import { createCallerTargets } from '@/services/agents/callerTargets';
import type { AgentFolders } from '@/services/agents/agentChoice';
import { createHeadlessHost, type HeadlessHost, type HostOptions } from '../mcp-server/src/host';
import type { Attachments, HeadlessPlatform } from '../mcp-server/src/platform';
import { commandsOutput } from '../mcp-server/src/commandsCli';
import { opsPlatform } from './platform';
import { createKeeper, type Gave } from './kept';
import type { Continued, KeptDocument } from '@/services/agents/continueDocument';

export interface FrontDocument { documentId: string; title: string; path: string | null; isDirty: boolean; part?: string; callers: string[] }

export interface SavedDocument { documentId: string; title: string; ok: boolean; error?: string; notices?: unknown }

export interface Ops {
  init(platform: HeadlessPlatform, options?: Partial<HostOptions>): Promise<void>;
  execute(id: string, params?: unknown, caller?: string | null): Promise<RanCommand>;
  runAll(calls: CommandCall[], caller: string | null): Promise<RanAsOne>;
  front(): FrontDocument;
  kept(): Promise<(KeptDocument | null)[]>;
  continue(doc: unknown, caller: string | null): Promise<Continued>;
  gave(taken: unknown): Gave;
  saveAll(): Promise<SavedDocument[]>;
  allow(folders: AgentFolders): Promise<AgentFolders>;
}

let host: HeadlessHost | null = null;
let attachments: Attachments | null = null;
const targets = createCallerTargets(() => started().app);
let keeper: ReturnType<typeof createKeeper> | null = null;

function started(): HeadlessHost {
  if (host === null) throw new Error('ops.init(platform) has not run yet.');
  return host;
}

async function forCaller<T extends { ok: boolean }>(caller: string | null, run: (ctx: CommandContext) => Promise<T>): Promise<T> {
  return targets.run(caller, await started().chosenContext(), run);
}

function keeping(): ReturnType<typeof createKeeper> {
  if (attachments === null) throw new Error('ops.init(platform) has not run yet.');
  return keeper ??= createKeeper(started().app, {
    attachments, targets,
    run: async (call) => runOne(call, await started().chosenContext()),
    choose: (path) => started().choose(path),
  });
}

const ops: Ops = {
  async init(platform, options = {}) {
    attachments = platform.attachments;
    host = await createHeadlessHost(platform, { root: null, backup: false, readOnly: false, ...options });
  },
  execute: (id, params = {}, caller = null) => forCaller(caller, (ctx) => runOne({ command: id, params }, ctx)),
  runAll: (calls, caller) => forCaller(caller, (ctx) => runAsOne(calls, ctx)),
  front() {
    const s = started().app.store.getState();
    const info = s.getOpenDocuments().find((doc) => doc.id === s.activeDocumentId);
    const part = s.ifcxReferences?.planning;
    return {
      documentId: s.activeDocumentId, title: mcpDocumentTitle(info), path: s.filePath, isDirty: info?.isDirty ?? false,
      callers: targets.callersIn(s.activeDocumentId, s.project.id),
      ...(part === undefined ? {} : { part }),
    };
  },
  kept: () => keeping().kept(),
  continue: (doc, caller) => keeping().continue(doc, caller),
  gave: (taken) => keeping().gave(taken),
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
