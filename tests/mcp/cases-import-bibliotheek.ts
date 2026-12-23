import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appStoreContext, makeMcpContext, rpcCommand, useAppStore, test, assert, assertEq, run } from './harness';
import { fileToolDeps, type McpFileFs } from '@/commands/files';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { scanForeignTargetBytes } from '@/services/ifc/foreign/targetForeignScan';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';

const S = () => useAppStore.getState();

const HOME = '/home/tester';
const files = new Map<string, string>();
const fs: McpFileFs = {
  homeDir: async () => HOME,
  exists: async (p) => files.has(p),
  stat: async () => { throw new Error('Import vraagt geen bestandsidentiteit op'); },
  writeTextFile: async (p, c) => { files.set(p, c); },
  readTextFile: async (p) => {
    const v = files.get(p);
    if (v === undefined) throw new Error(`ENOENT: ${p}`);
    return v;
  },
  readFile: async (p) => {
    const v = files.get(p);
    if (v === undefined) throw new Error(`ENOENT: ${p}`);
    return new TextEncoder().encode(v);
  },
  scanTarget: async (p) => (files.has(p) ? await scanForeignTargetBytes(new TextEncoder().encode(files.get(p)!)) : null),
};
fileToolDeps.getFs = async () => fs;

function callTool(name: string, args: unknown, ctx: CommandContext): Promise<CommandResult> {
  return rpcCommand(name, args, ctx);
}
async function callOk(name: string, args: unknown, ctx: CommandContext): Promise<CommandOk> {
  const res = await callTool(name, args, ctx);
  assert(res.ok, `${name} gaf een fout: ${res.ok ? '' : res.error}`);
  return res as CommandOk;
}

function resetToSingleEmptyDocument(): void {
  for (const d of [...S().documents]) {
    if (d.id !== S().activeDocumentId) S().closeDocument(d.id);
  }
  S().closeDocument(S().activeDocumentId);
}

const SOURCE = `${HOME}/gekoppeld-project.ifc`;

function writeLinkedSource(): { companyId: string; poolResId: string } {
  resetToSingleEmptyDocument();
  const companyId = S().addCompany('Testbedrijf');
  const poolResId = S().addPoolResource(companyId, {
    name: 'Kraanmachinist', type: 'LABOR', description: 'Bibliotheekafspraak', maxUnits: 2, costPerHour: 65,
  })!;
  S().bindProjectToCompany(companyId);
  S().addLibraryResourceToProject(companyId, poolResId);
  S().addTask({ name: 'Taak A' });
  S().runCPM();
  const content = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  assert(content.includes("'CompanyId'"), 'nulmeting: het bronbestand draagt de bibliotheekkoppeling (CompanyId)');
  assert(content.includes("'LibraryOrigin'"), 'nulmeting: het bronbestand draagt herkomststempels (LibraryOrigin)');
  files.set(SOURCE, content);
  resetToSingleEmptyDocument();
  return { companyId, poolResId };
}

function assertLinked(companyId: string, poolResId: string, label: string): void {
  const s = S();
  assertEq(s.project.companyId, companyId, `${label}: companyId blijft staan`);
  assertEq(s.project.companyName, 'Testbedrijf', `${label}: companyName blijft staan`);
  assertEq(s.resources.length, 1, `${label}: de ene resource is ingelezen`);
  const origin = s.resources[0].libraryOrigin;
  assert(!!origin, `${label}: de resource houdt zijn libraryOrigin-stempel`);
  assertEq(origin!.companyId, companyId, `${label}: stempel wijst naar de bibliotheek`);
  assertEq(origin!.libraryItemId, poolResId, `${label}: stempel wijst naar het bibliotheekitem`);
}

test('import_schedule (IFC) opent een gekoppeld project GEKOPPELD — zelfde semantiek als Bestand → Openen', async () => {
  const { companyId, poolResId } = writeLinkedSource();
  const ctx = makeMcpContext(appStoreContext);
  const res = await callOk('file.open', { path: SOURCE }, ctx);
  const data = res.data as { filePath: string | null; reusedActiveTab: boolean; format: string };
  assertEq(data.format, 'IFC', 'IFC herkend');
  assertEq(data.reusedActiveTab, true, 'het lege starttabblad is hergebruikt');
  assertEq(S().filePath, SOURCE, 'het bronpad is het opslagdoel (Ctrl+S schrijft daarheen terug)');
  assertLinked(companyId, poolResId, 'na AI-import');
});

test('het bibliotheekslot geldt na een AI-import: tariefwijziging op een bibliotheekresource wordt geweigerd', async () => {
  writeLinkedSource();
  const ctx = makeMcpContext(appStoreContext);
  await callOk('file.open', { path: SOURCE }, ctx);
  const resourceId = S().resources[0].id;
  const res = await callTool('resource.edit', {
    actions: [{ action: 'update', id: resourceId, costPerHour: 999 }],
  }, ctx);
  assert(!res.ok && res.code === 'VALIDATION', `de tariefwijziging hoort geweigerd te worden, kreeg ${JSON.stringify(res)}`);
  const error = res.ok ? '' : res.error;
  assert(error.includes(resourceId) && error.includes('costPerHour'), `de weigering noemt item en veld, kreeg: ${error}`);
  assertEq(S().resources[0].costPerHour, 65, 'het bibliotheektarief is ongewijzigd');
});

test('opnieuw opslaan na een AI-import behoudt de koppeling in het bronbestand', async () => {
  const { companyId, poolResId } = writeLinkedSource();
  const ctx = makeMcpContext(appStoreContext);
  await callOk('file.open', { path: SOURCE }, ctx);

  assertEq(S().filePath, SOURCE, 'Ctrl+S-doel is het bronbestand');
  const ctrlS = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  assert(ctrlS.includes("'CompanyId'"), 'wat Ctrl+S terugschrijft draagt de bibliotheekkoppeling nog (CompanyId)');
  assert(ctrlS.includes("'LibraryOrigin'"), 'wat Ctrl+S terugschrijft draagt de herkomststempels nog (LibraryOrigin)');

  const exp = await callOk('file.export', { path: SOURCE, overwrite: true }, ctx);
  assertEq((exp.data as { overwritten: boolean }).overwritten, true, 'het bronbestand is overschreven');
  const written = files.get(SOURCE)!;
  assert(written.includes("'CompanyId'") && written.includes("'LibraryOrigin'"),
    'het overschreven bronbestand draagt koppeling + stempels nog');
  resetToSingleEmptyDocument();
  await callOk('file.open', { path: SOURCE }, makeMcpContext(appStoreContext));
  assertLinked(companyId, poolResId, 'na opslaan + heropenen');
});

test('buiten fileSlice/projectSlice roept geen broncode `applyLoadedProject` rechtstreeks aan', () => {
  const kandidaten = [
    fileURLToPath(new URL('../../src/', import.meta.url).href),
    resolvePath(process.cwd(), 'src'),
  ];
  const srcRoot = kandidaten.find((p) => existsSync(p));
  assert(!!srcRoot, `de broncontrole vindt src/ (geprobeerd: ${kandidaten.join(', ')})`);
  const bestanden: string[] = [];
  const loop = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = joinPath(dir, entry.name);
      if (entry.isDirectory()) loop(full);
      else if (/\.tsx?$/.test(entry.name)) bestanden.push(full);
    }
  };
  loop(srcRoot!);
  assert(bestanden.length > 100, 'de broncontrole leest een plausibel aantal bronbestanden');
  const toegestaan = new Set(['state/slices/fileSlice/exportImport.ts', 'state/slices/projectSlice.ts']);
  const aanroepers = bestanden
    .filter((f) => /\.applyLoadedProject\(/.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(srcRoot!.length).replace(/^\/+/, '').split('\\').join('/'));
  assertEq(aanroepers.filter((f) => !toegestaan.has(f)), [],
    'gebruik `openAsDocument` (echt open-pad: opslagdoel + linkedOpen) of `loadState` (losse load), '
    + 'geen eigen `applyLoadedProject`-opts');
  assert(aanroepers.includes('state/slices/fileSlice/exportImport.ts'), 'de check ziet de echte aanroeper (geen lege zoekactie)');
});

await run();
