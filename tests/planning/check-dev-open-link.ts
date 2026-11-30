import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkVoltooid } from './checkVoltooid';

(globalThis as unknown as { document: { documentElement: { dir: string; lang: string } } }).document = {
  documentElement: { dir: 'ltr', lang: 'en' },
};
const { devFilePath } = await import('@/utils/devOpenLink');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`${ok ? 'OK ' : 'XX '} dev-open-link: ${label}`);
  if (!ok) failures++;
};

check(devFilePath('examples/03-kantoorgebouw-zuidas.ifc') === 'examples/03-kantoorgebouw-zuidas.ifc', 'voorbeeld uit examples/');
check(devFilePath('ronde 2/plan #1.xer') === 'ronde%202/plan%20%231.xer', 'submap en tekens gecodeerd');
for (const bad of [null, '', '../package.json', 'a/../../x', '/etc/passwd', 'a//b', './a', 'a\\b']) {
  check(devFilePath(bad) === null, `geweigerd: ${JSON.stringify(bad)}`);
}

const esbuild = join(root, 'node_modules/.bin/esbuild');
function prodTransform(file: string): string {
  return execFileSync(esbuild, [
    join(root, file), '--minify', '--format=esm', '--log-level=error',
    '--define:import.meta.env.DEV=false', '--define:import.meta.env.PROD=true',
  ], { encoding: 'utf8' });
}
const app = prodTransform('src/App.tsx');
check(!app.includes('devOpenLink'), 'App.tsx: de import van devOpenLink valt weg');
check(!prodTransform('src/components/dialogs/ProgressImportDialog.tsx').includes('devOpenLink'),
  'ProgressImportDialog.tsx: de import van devOpenLink valt weg');
check(!prodTransform('src/components/ribbon/ai/AiConnectionGroup.tsx').includes('devOpenLink'),
  'AiConnectionGroup.tsx: de import van devOpenLink valt weg');
const settings = prodTransform('src/utils/settingsStore.ts');
check(!/["']theme["']\)/.test(settings) && !settings.includes('location.search'), 'settingsStore.ts: ?theme valt weg');
const devTransform = (file: string) => execFileSync(esbuild, [join(root, file), '--minify', '--format=esm',
  '--log-level=error', '--define:import.meta.env.DEV=true', '--define:import.meta.env.PROD=false'], { encoding: 'utf8' });
check(devTransform('src/App.tsx').includes('devOpenLink'), 'tegenproef: App.tsx in dev houdt de import');
check(devTransform('src/components/dialogs/ProgressImportDialog.tsx').includes('devOpenLink'), 'tegenproef: de dialoog in dev houdt de import');
check(devTransform('src/components/ribbon/ai/AiConnectionGroup.tsx').includes('devOpenLink'), 'tegenproef: de groep Verbinding in dev houdt de import');
check(devTransform('src/utils/settingsStore.ts').includes('location.search'), 'tegenproef: settingsStore.ts in dev leest ?theme');

const probeDir = mkdtempSync(join(tmpdir(), 'ops-dev-open-link-'));
const probe = join(probeDir, 'theme-probe.mjs');
execFileSync(esbuild, [join(root, 'src/utils/settingsStore.ts'), '--bundle', '--platform=node', '--format=esm',
  '--log-level=error', `--alias:@=${join(root, 'src')}`, '--define:import.meta.env.DEV=true',
  '--define:import.meta.env.PROD=false', `--outfile=${probe}`]);
const probeTheme = (tauri: boolean, theme = 'dark') => execFileSync(process.execPath, ['--input-type=module', '-e', `
  globalThis.localStorage = { getItem: () => 'light', setItem() {}, removeItem() {} };
  globalThis.window = { location: { search: '?theme=${theme}' } ${tauri ? ', __TAURI_INTERNALS__: {}' : ''} };
  const { peekTheme, initTheme } = await import(${JSON.stringify(pathToFileURL(probe).href)});
  console.log(peekTheme() + ',' + await initTheme());`], { encoding: 'utf8' }).trim();
check(probeTheme(false) === 'dark,dark', `browser-dev: ?theme=dark geeft dark (${probeTheme(false)})`);
check(probeTheme(true) === 'light,light', `Tauri-dev: ?theme=dark negeert de link, bewaard light blijft (${probeTheme(true)})`);
check(probeTheme(false, 'high-contrast') === 'high-contrast,high-contrast',
  `browser-dev: ?theme=high-contrast geeft high-contrast (${probeTheme(false, 'high-contrast')})`);
check(probeTheme(false, 'paars') === 'light,light', `browser-dev: onbekend ?theme negeert de link (${probeTheme(false, 'paars')})`);
rmSync(probeDir, { recursive: true, force: true });
check(/import\.meta\.env\.DEV && !isTauri\(\) &&[^\n]*\n\s*void import\(['"]@\/utils\/devOpenLink['"]\)/
  .test(readFileSync(join(root, 'src/App.tsx'), 'utf8')), 'App.tsx: ?open alleen met DEV en zonder Tauri');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
const importers = walk(join(root, 'src'))
  .filter(p => /(from\s+|import\()['"][^'"]*devOpenLink['"]/.test(readFileSync(p, 'utf8')))
  .map(p => relative(root, p));
const devLinkImporters = ['src/App.tsx', 'src/components/dialogs/ProgressImportDialog.tsx', 'src/components/ribbon/ai/AiConnectionGroup.tsx'];
check(JSON.stringify([...importers].sort()) === JSON.stringify([...devLinkImporters].sort()),
  `alleen App.tsx, ProgressImportDialog.tsx en AiConnectionGroup.tsx importeren devOpenLink (${importers.join(', ')})`);
for (const file of devLinkImporters) {
  check(/import\(['"]@\/utils\/devOpenLink['"]\)/.test(readFileSync(join(root, file), 'utf8')), `${file} laadt devOpenLink dynamisch`);
}

if (failures > 0) process.exit(1);
checkVoltooid();
