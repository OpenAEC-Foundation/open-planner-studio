import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { AppTarget } from './proxy';

export interface AppLauncherOptions {
  programFile: string;
  findApp: () => AppTarget | null;
  log: (line: string) => void;
  waitMs?: number;
  everyMs?: number;
}

interface ProgramFile { program: string; launchFlag: string }

function programOf(file: string): ProgramFile | null {
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as Partial<ProgramFile>;
    return typeof json.program === 'string' && typeof json.launchFlag === 'string' ? { program: json.program, launchFlag: json.launchFlag } : null;
  } catch {
    return null;
  }
}

export function createAppLauncher(opts: AppLauncherOptions): () => Promise<string | null> {
  const waitMs = opts.waitMs ?? 60_000;
  const everyMs = opts.everyMs ?? 500;
  return async () => {
    const known = programOf(opts.programFile);
    if (known === null) return 'it was never opened on this computer, so this MCP server does not know where it is';
    const started = await new Promise<string | null>((resolve) => {
      const child = spawn(known.program, [known.launchFlag], { detached: true, stdio: 'ignore' });
      child.once('error', (error) => resolve(`${known.program} could not be started (${error.message})`));
      child.once('spawn', () => { child.unref(); resolve(null); });
    });
    if (started !== null) return started;
    opts.log(`started the app for the assistant: ${known.program} ${known.launchFlag}`);
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
      if (opts.findApp() !== null) return null;
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
    return `it did not open its AI connection within ${Math.round(waitMs / 1000)} seconds`;
  };
}
