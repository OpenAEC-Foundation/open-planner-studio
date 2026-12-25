import { promises as fsp } from 'node:fs';
import { MCP_SERVER_VERSION } from '@/services/mcp/dispatcher';
import { EMBEDDED_ASSETS } from 'ops:embedded-assets';
import { REPORT_FILES, REPORT_LOCALES } from 'ops:report-files';
import { IFCX_SAVE_WASM } from 'ops:ifcx-save';
import { provideIfcxSaveModule } from '@/services/ifc/ifcx/ifcxSave';
import { embeddedReportFiles } from './reportFiles';
import { parseOptions, validateToken, OPTION_HELP, type ServerOptions } from './options';
import { createHeadlessHost } from './host';
import { platformDiscoveryDirs } from './appLock';
import { defaultDataDir } from './backupFs';
import { runStdio } from './stdio';
import { startHttpTransport } from './http';
import { commandsOutput } from './commandsCli';
import { documentsFolder, readAgentChoice } from './agentFiles';

const log = (line: string) => process.stderr.write(`[ops-mcp] ${line}\n`);

function consoleToStderr(): void {
  const toErr = (...args: unknown[]) => { console.error(...args); };
  console.log = toErr;
  console.info = toErr;
  console.debug = toErr;
  console.warn = toErr;
}

const writeStdout = (text: string) => new Promise<void>((resolve) => { process.stdout.write(text, () => resolve()); });

async function readToken(opts: ServerOptions): Promise<string> {
  if (opts.token !== null) return validateToken(opts.token);
  if (opts.tokenFile !== null) return validateToken(await fsp.readFile(opts.tokenFile, 'utf8'));
  throw new Error('The HTTP transport needs a Bearer token: set OPS_MCP_TOKEN or --token-file (for example: openssl rand -hex 32)');
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args[0] === 'commands') {
    const { text, code } = commandsOutput(args.slice(1));
    if (code === 0) await writeStdout(text);
    else process.stderr.write(text);
    return code;
  }
  let opts: ServerOptions;
  try {
    opts = parseOptions(args, process.env, process.cwd());
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (opts.help) {
    await writeStdout(OPTION_HELP);
    return 0;
  }
  if (opts.version) {
    await writeStdout(`${MCP_SERVER_VERSION}\n`);
    return 0;
  }
  if (opts.transport === 'stdio') consoleToStderr();

  let token = '';
  try {
    if (opts.transport === 'http') token = await readToken(opts);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return 2;
  }

  provideIfcxSaveModule(async () => Buffer.from(IFCX_SAVE_WASM, 'base64'));
  const dataDir = opts.dataDir ?? defaultDataDir();
  const discoveryDirs = opts.discoveryDir !== null ? [opts.discoveryDir] : platformDiscoveryDirs();
  const host = await createHeadlessHost({
    root: opts.root, agent: () => readAgentChoice(), documents: documentsFolder(), dataDir, backup: opts.backup, readOnly: opts.readOnly, assets: EMBEDDED_ASSETS, open: opts.open,
    reportFiles: embeddedReportFiles(REPORT_FILES, REPORT_LOCALES),
    discoveryDirs,
  });
  log(`version ${MCP_SERVER_VERSION}; ${opts.root === null ? 'folders chosen in the app, now ' : 'working folder '}${host.root}; ` +
    `MCP backups ${opts.backup ? `in ${dataDir}` : 'off'}${opts.readOnly ? '; read-only' : ''}; ` +
    `files open in the desktop app from ${discoveryDirs.join(', ')}`);

  if (opts.transport === 'stdio') {
    await runStdio({
      input: process.stdin, output: process.stdout,
      buildContext: host.buildContext, handleMessage: host.handleMessage,
    });
    return 0;
  }

  const http = await startHttpTransport({
    token, host: opts.host, port: opts.port,
    buildContext: host.buildContext, handleMessage: host.handleMessage, log,
  });
  log(`listening on ${http.url}`);
  await new Promise<void>((resolve) => {
    const stop = () => { void http.close().then(resolve); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return 0;
}

main().then(
  (code) => { process.exitCode = code; },
  (error: unknown) => {
    log(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
).finally(() => {
  process.exit();
});
