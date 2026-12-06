// Mechanische eigendomsgrens voor storegebonden runtimecode.
//
// Deze check draait de echte repositorypoort en bewijst daarnaast met tijdelijke bronfixtures dat
// de poort semantische importdeclaraties beoordeelt (geen commentaar-grep), verboden singleton-
// bindingen afwijst en domeinlogica in de twee compatibiliteitsadapters niet laat binnensluipen.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;

function ok(label: string, condition: boolean, detail = ''): void {
  checks++;
  if (!condition) diffs.push(`${label}${detail ? `: ${detail}` : ''}`);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, 'scripts', 'verify-store-boundaries.mjs');

function run(checkRoot: string) {
  return spawnSync(process.execPath, [script, '--root', checkRoot], {
    cwd: root,
    encoding: 'utf8',
  });
}

function fixture(files: Record<string, string>): string {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'ops-store-boundaries-'));
  for (const [relative, source] of Object.entries(files)) {
    const target = join(fixtureRoot, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, source, 'utf8');
  }
  return fixtureRoot;
}

// 1. De actuele repository moet door exact dezelfde poort als `npm run verify`.
const repository = run(root);
ok('1 actuele storegrenzen zijn groen', repository.status === 0,
  `${repository.stdout}${repository.stderr}`.trim());

// 2. Commentaartekst en type-only imports zijn geen runtime-singletonlek.
const cleanRoot = fixture({
  'src/services/mcp/tools/clean.ts': [
    "// import { useAppStore } from '@/state/appStore';",
    "import type { AppState, AppStoreContext } from '@/state/appStore';",
    'export function read(context: AppStoreContext): AppState {',
    '  return context.store.getState();',
    '}',
  ].join('\n'),
});
try {
  const clean = run(cleanRoot);
  ok('2 commentaar en type-imports blijven toegestaan', clean.status === 0,
    `${clean.stdout}${clean.stderr}`.trim());
} finally {
  rmSync(cleanRoot, { recursive: true, force: true });
}

// 3. Eén fixture injecteert twee onafhankelijke overtredingen. De poort moet beide rapporteren:
// een echte value-import in storegebonden toolcode én een storemutatie in een dunne adapter.
const brokenRoot = fixture({
  'src/services/mcp/tools/leak.ts': [
    "import { appStoreContext } from '@/state/appStore';",
    'export const leaked = appStoreContext;',
  ].join('\n'),
  'src/state/batchTransaction.ts': [
    "import { appStoreContext } from './appStore';",
    'export const leakedState = appStoreContext.store.getState();',
  ].join('\n'),
  'src/state/mcpTransaction.ts': "export { createMcpTransactions } from './runtime/createMcpTransactions';\n",
  // De headless kern mag zelfs de fabriek niet uit `appStore` halen: die import laadt de singleton.
  'src/core/leak.ts': [
    "import { createAppStoreContext } from '@/state/appStore';",
    'export const ctx = createAppStoreContext();',
  ].join('\n'),
  // De opslagworker laadt de fabriek, nooit de singleton (#804 stap 4).
  'src/services/ifc/saveWorker/leak.worker.ts': "import { useAppStore } from '@/state/appStore';\nexport const hook = useAppStore;\n",
});
try {
  const broken = run(brokenRoot);
  const output = `${broken.stdout}${broken.stderr}`;
  ok('3 verboden singletonimport geeft exit ongelijk aan nul', broken.status !== 0, output.trim());
  ok('3a rapport noemt het lekkende toolbestand', output.includes('src/services/mcp/tools/leak.ts'), output.trim());
  ok('3b rapport noemt de verboden singletonbinding', output.includes('appStoreContext'), output.trim());
  ok('3d een appStore-waarde-import in de headless kern wordt gemeld',
    output.includes('src/core/leak.ts') && output.includes('createAppStoreContext'), output.trim());
  ok('3e een appStore-waarde-import in de opslagworker wordt gemeld',
    output.includes('src/services/ifc/saveWorker/leak.worker.ts') && output.includes('useAppStore'), output.trim());
  ok('3c adapterlogica wordt afzonderlijk gemeld',
    output.includes('src/state/batchTransaction.ts') && output.includes('.getState('), output.trim());
} finally {
  rmSync(brokenRoot, { recursive: true, force: true });
}

const xmutRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { s.beta = 1; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const xmut = run(xmutRoot);
  const output = `${xmut.stdout}${xmut.stderr}`;
  ok('4 directe cross-slice write in een slicebestand geeft exit ongelijk aan nul', xmut.status !== 0, output.trim());
  ok('4a rapport noemt het slicebestand', output.includes('src/state/slices/alphaSlice.ts'), output.trim());
  ok('4b rapport noemt het gemuteerde veld en de eigenaar',
    output.includes("'beta'") && output.includes('src/state/slices/betaSlice.ts'), output.trim());
} finally {
  rmSync(xmutRoot, { recursive: true, force: true });
}

const assignRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { Object.assign(s.beta, { x: 1 }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: { x: number }; }\n',
});
try {
  const assign = run(assignRoot);
  const output = `${assign.stdout}${assign.stderr}`;
  ok('5 Object.assign op een cross-slice veld wordt gemeld',
    assign.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'beta'"), output.trim());
} finally {
  rmSync(assignRoot, { recursive: true, force: true });
}

const helperRoot = fixture({
  'src/state/alphaHelper.ts': [
    'export function bumpBeta(s: { beta: number }): void { s.beta = 1; }',
  ].join('\n'),
  'src/state/slices/alphaSlice.ts': [
    "import { bumpBeta } from '../alphaHelper';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { bumpBeta(s); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const helper = run(helperRoot);
  ok('6 veld-logica in een gedeelde helper buiten de slices blijft toegestaan', helper.status === 0,
    `${helper.stdout}${helper.stderr}`.trim());
} finally {
  rmSync(helperRoot, { recursive: true, force: true });
}

const mutateRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { s.beta = 1; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const mutate = run(mutateRoot);
  const output = `${mutate.stdout}${mutate.stderr}`;
  ok('7 runtime.mutate-draft naar cross-slice veld wordt gemeld',
    mutate.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'beta'"),
    output.trim());
} finally {
  rmSync(mutateRoot, { recursive: true, force: true });
}

const produceRoot = fixture({
  'src/state/gridTransaction.ts': [
    "import { produce } from 'immer';",
    'export interface GridTransactionSlice { run: (state: any) => any; }',
    'export function run(state: any): any {',
    '  return produce(state, draft => { draft.beta = 1; });',
    '}',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const produceRun = run(produceRoot);
  const output = `${produceRun.stdout}${produceRun.stderr}`;
  ok('8 produce-draft (gridtransactie) naar cross-slice veld wordt gemeld',
    produceRun.status !== 0 && output.includes('src/state/gridTransaction.ts') && output.includes("'beta'"),
    output.trim());
} finally {
  rmSync(produceRoot, { recursive: true, force: true });
}

const shadowRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; run: (s: any) => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { s.alpha = 2; }),',
    '  run: (s: any) => { s.beta = 1; },',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const shadow = run(shadowRoot);
  ok('9 ongerelateerde parameter met dezelfde naam als een set-callback-parameter is geen state-root',
    shadow.status === 0, `${shadow.stdout}${shadow.stderr}`.trim());
} finally {
  rmSync(shadowRoot, { recursive: true, force: true });
}

const shorthandRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => { const beta = 1; set({ alpha: 2, beta }); }',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const shorthand = run(shorthandRoot);
  const output = `${shorthand.stdout}${shorthand.stderr}`;
  ok('10 shorthand-property in een set-patch naar cross-slice veld wordt gemeld',
    shorthand.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'beta'"),
    output.trim());
} finally {
  rmSync(shorthandRoot, { recursive: true, force: true });
}

const ownShorthandRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => { const alpha = 2; set({ alpha }); }',
    '});',
  ].join('\n'),
});
try {
  const ownShorthand = run(ownShorthandRoot);
  ok('11 shorthand-property van het eigen veld in een set-patch blijft toegestaan', ownShorthand.status === 0,
    `${ownShorthand.stdout}${ownShorthand.stderr}`.trim());
} finally {
  rmSync(ownShorthandRoot, { recursive: true, force: true });
}

const indexedRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { const i = 0; s.betas[i].label = "x"; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const indexed = run(indexedRoot);
  const output = `${indexed.stdout}${indexed.stderr}`;
  ok('12 geïndexeerde write s.betas[i].label in een StoreRuntime.mutate-draft wordt gemeld',
    indexed.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(indexedRoot, { recursive: true, force: true });
}

const localFnRoot = fixture({
  'src/state/gridTransaction.ts': [
    "import { produce } from 'immer';",
    'function applyEdits(state: any): void { state.beta = 1; }',
    'export function run(state: any): any {',
    '  return produce(state, (draft: any) => { applyEdits(draft); });',
    '}',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const localFn = run(localFnRoot);
  const output = `${localFn.stdout}${localFn.stderr}`;
  ok('13 draft doorgegeven aan een same-file lokale functie wordt gevolgd en gemeld',
    localFn.status !== 0 && output.includes('src/state/gridTransaction.ts') && output.includes("'beta'"),
    output.trim());
} finally {
  rmSync(localFnRoot, { recursive: true, force: true });
}

const unrelatedMutateRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: (data: any) => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: (data: any) => { data.mutate((s: any) => { s.beta = 1; }); },',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const unrelated = run(unrelatedMutateRoot);
  ok('14 een .mutate-methode op een ongerelateerd object is geen StoreRuntime-drafttransactie',
    unrelated.status === 0, `${unrelated.stdout}${unrelated.stderr}`.trim());
} finally {
  rmSync(unrelatedMutateRoot, { recursive: true, force: true });
}

const itemAliasRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const src = s.betas.find((b: any) => b.id === "x");',
    '    if (!src) return false;',
    '    src.label = "y";',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string; label: string }[]; }\n',
});
try {
  const itemAlias = run(itemAliasRoot);
  const output = `${itemAlias.stdout}${itemAlias.stderr}`;
  ok('15 item-alias via lookup (s.betas.find) naar cross-slice write wordt gemeld',
    itemAlias.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(itemAliasRoot, { recursive: true, force: true });
}

const iterationDeleteRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    for (const item of s.betas) { delete item.label; }',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string; label?: string }[]; }\n',
});
try {
  const iterationDelete = run(iterationDeleteRoot);
  const output = `${iterationDelete.stdout}${iterationDelete.stderr}`;
  ok('16 iteratie-delete (for..of s.betas) naar cross-slice write wordt gemeld',
    iterationDelete.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(iterationDeleteRoot, { recursive: true, force: true });
}

const shadowedRuntimeRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'type OtherRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; run: (runtime: OtherRuntime, set: any) => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { s.alpha = 2; }),',
    '  run: (runtime: OtherRuntime, set2: any) => runtime.mutate(set2, (s: any) => { s.beta = 1; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const shadowedRuntime = run(shadowedRuntimeRoot);
  ok('17 een unrelated param genaamd runtime (ander type dan StoreRuntime) is geen drafttransactie',
    shadowedRuntime.status === 0, `${shadowedRuntime.stdout}${shadowedRuntime.stderr}`.trim());
} finally {
  rmSync(shadowedRuntimeRoot, { recursive: true, force: true });
}

const duplicateLocalFnRoot = fixture({
  'src/state/gridTransaction.ts': [
    "import { produce } from 'immer';",
    'function applyEdits(draft: any): void { draft.beta = 1; }',
    'function shadow(): void {',
    '  function applyEdits(x: any): void { x.alpha = 2; }',
    '  applyEdits({ alpha: 1 });',
    '}',
    'export function run(state: any): any {',
    '  return produce(state, (draft: any) => { applyEdits(draft); });',
    '}',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const duplicateLocalFn = run(duplicateLocalFnRoot);
  const output = `${duplicateLocalFn.stdout}${duplicateLocalFn.stderr}`;
  ok('18 een nested functie met dezelfde naam vervangt niet de lexicaal zichtbare draft-helper',
    duplicateLocalFn.status !== 0 && output.includes('src/state/gridTransaction.ts') && output.includes("'beta'"),
    output.trim());
} finally {
  rmSync(duplicateLocalFnRoot, { recursive: true, force: true });
}

const pushFieldRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { s.betas.push({ id: "x" }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string }[]; }\n',
});
try {
  const pushField = run(pushFieldRoot);
  const output = `${pushField.stdout}${pushField.stderr}`;
  ok('19 push op een cross-slice draft-veld wordt gemeld',
    pushField.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(pushFieldRoot, { recursive: true, force: true });
}

const pushAliasRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const item = s.betas.find((b: any) => b.id === "x");',
    '    if (item) item.tags.push("y");',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string; tags: string[] }[]; }\n',
});
try {
  const pushAlias = run(pushAliasRoot);
  const output = `${pushAlias.stdout}${pushAlias.stderr}`;
  ok('20 push op een item-alias van een cross-slice veld wordt gemeld',
    pushAlias.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(pushAliasRoot, { recursive: true, force: true });
}

const castDeleteRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { delete (s.view as any).columns; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { view: { columns?: string[] } }\n',
});
try {
  const castDelete = run(castDeleteRoot);
  const output = `${castDelete.stdout}${castDelete.stderr}`;
  ok('21 delete via een cast/parenthesized target (s.view as …).columns wordt gemeld',
    castDelete.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'view'"),
    output.trim());
} finally {
  rmSync(castDeleteRoot, { recursive: true, force: true });
}

const literalKeyRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { s["betas"][0].label = "x"; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const literalKey = run(literalKeyRoot);
  const output = `${literalKey.stdout}${literalKey.stderr}`;
  ok('22 write via string-literal element key s["betas"][0].label wordt gemeld',
    literalKey.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(literalKeyRoot, { recursive: true, force: true });
}

const assignAliasRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const item = s.betas.find((b: any) => b.id === "x");',
    '    if (item) Object.assign(item, { label: "y" });',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string; label: string }[]; }\n',
});
try {
  const assignAlias = run(assignAliasRoot);
  const output = `${assignAlias.stdout}${assignAlias.stderr}`;
  ok('23 Object.assign op een item-alias van een cross-slice veld wordt gemeld',
    assignAlias.status !== 0 && output.includes('src/state/slices/alphaSlice.ts') && output.includes("'betas'"),
    output.trim());
} finally {
  rmSync(assignAliasRoot, { recursive: true, force: true });
}

const detachedMapRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const item = s.betas.map((b: any) => ({ ...b }))[0];',
    '    item.label = "y";',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { id: string; label: string }[]; }\n',
});
try {
  const detachedMap = run(detachedMapRoot);
  ok('24 een detached copy via map(b => ({ ...b })) is geen draft-alias; schrijven erop mag',
    detachedMap.status === 0, `${detachedMap.stdout}${detachedMap.stderr}`.trim());
} finally {
  rmSync(detachedMapRoot, { recursive: true, force: true });
}

const helperCallbackRoot = fixture({
  'src/state/alphaHelper.ts': [
    'export function applyCal(s: any, cb: (d: any) => void): void { cb(s); }',
  ].join('\n'),
  'src/state/slices/alphaSlice.ts': [
    "import { applyCal } from '../alphaHelper';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { applyCal(s, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const helperCallback = run(helperCallbackRoot);
  ok('25 een draft-callback naar een geimporteerde helper wordt niet gevolgd (de helper is eigenaar)',
    helperCallback.status === 0, `${helperCallback.stdout}${helperCallback.stderr}`.trim());
} finally {
  rmSync(helperCallbackRoot, { recursive: true, force: true });
}

const ownPushRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alphas: number[]; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alphas: [],',
    '  doIt: () => runtime.mutate(set, (s: any) => { s.alphas.push(1); }),',
    '});',
  ].join('\n'),
});
try {
  const ownPush = run(ownPushRoot);
  ok('26 push op het eigen veld van de slice blijft toegestaan', ownPush.status === 0,
    `${ownPush.stdout}${ownPush.stderr}`.trim());
} finally {
  rmSync(ownPushRoot, { recursive: true, force: true });
}

const nullishRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => { s.beta ??= 2; }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number | null; }\n',
});
try {
  const nullish = run(nullishRoot);
  const output = `${nullish.stdout}${nullish.stderr}`;
  ok('27 ??= op een cross-slice veld wordt gemeld',
    nullish.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(nullishRoot, { recursive: true, force: true });
}

const quotedPatchRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set({ "beta": 2 }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const quotedPatch = run(quotedPatchRoot);
  const output = `${quotedPatch.stdout}${quotedPatch.stderr}`;
  ok('28 string-literal key in een set-patch naar cross-slice veld wordt gemeld',
    quotedPatch.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(quotedPatchRoot, { recursive: true, force: true });
}

const destructureRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const { betas } = s;',
    '    betas[0].label = "x";',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const destructure = run(destructureRoot);
  const output = `${destructure.stdout}${destructure.stderr}`;
  ok('29 veld gedestructureerd uit de draft (const { betas } = s) wordt als alias getrackt',
    destructure.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(destructureRoot, { recursive: true, force: true });
}

const sliceCopySortRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    rows.sort((a: any, b: any) => a.label.localeCompare(b.label));',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const sliceCopySort = run(sliceCopySortRoot);
  ok('30 sort op een slice()-kopie van een cross-slice veld is geen store-write',
    sliceCopySort.status === 0, `${sliceCopySort.stdout}${sliceCopySort.stderr}`.trim());
} finally {
  rmSync(sliceCopySortRoot, { recursive: true, force: true });
}

const sliceCopyElementRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    rows[0].label = "x";',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const sliceCopyElement = run(sliceCopyElementRoot);
  const output = `${sliceCopyElement.stdout}${sliceCopyElement.stderr}`;
  ok('31 element-write via een slice()-kopie raakt wel een draft-item en wordt gemeld',
    sliceCopyElement.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(sliceCopyElementRoot, { recursive: true, force: true });
}

const multiOriginRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'function apply(rows: any): void { rows[0].x = 2; }',
    'export interface AlphaSlice { alphas: { x: number }[]; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alphas: [{ x: 1 }],',
    '  doIt: () => runtime.mutate(set, (s: any) => { apply(s.alphas); apply(s.betas); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { x: number }[]; }\n',
});
try {
  const multiOrigin = run(multiOriginRoot);
  const output = `${multiOrigin.stdout}${multiOrigin.stderr}`;
  ok('32 een lokale helper die met een foreign veld wordt aangeroepen wordt gemeld (alle field-origins)',
    multiOrigin.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(multiOriginRoot, { recursive: true, force: true });
}

const relayingCallbackRoot = fixture({
  'src/state/calendarTasks.ts': 'export function applyCalendarLibraryChange(s: any, mutate: (s: any) => void): void { mutate(s); }\n',
  'src/state/slices/alphaSlice.ts': [
    "import { applyCalendarLibraryChange } from '../calendarTasks';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { applyCalendarLibraryChange(s, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const relayingCallback = run(relayingCallbackRoot);
  const output = `${relayingCallback.stdout}${relayingCallback.stderr}`;
  ok('33 een slice-callback die de draft krijgt via applyCalendarLibraryChange wordt gevolgd en gemeld',
    relayingCallback.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(relayingCallbackRoot, { recursive: true, force: true });
}

const destructuredRuntimeRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'interface FileSliceDeps { runtime: StoreRuntime; set: unknown; get: unknown }',
    'function createFileSliceShared({ runtime, set, get }: FileSliceDeps) {',
    '  return { runtime, set, get };',
    '}',
    'type FileSliceShared = ReturnType<typeof createFileSliceShared>;',
    'function work(shared: FileSliceShared, set: any): void {',
    '  const { runtime } = shared;',
    '  runtime.mutate(set, (s: any) => { s.beta = 1; });',
    '}',
    'export interface AlphaSlice { alpha: number; work: (shared: FileSliceShared) => void; }',
    'export const createAlphaSlice = () => ({ alpha: 0, work }),',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const destructuredRuntime = run(destructuredRuntimeRoot);
  const output = `${destructuredRuntime.stdout}${destructuredRuntime.stderr}`;
  ok('34 een StoreRuntime gedestructureerd uit een inferred host-type (ReturnType<typeof …>) telt als runtime',
    destructuredRuntime.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(destructuredRuntimeRoot, { recursive: true, force: true });
}

const laterDirectCallRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'function sortRows(rows: any): void { rows.sort(); }',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    sortRows(s.betas.slice());',
    '    sortRows(s.betas);',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const laterDirectCall = run(laterDirectCallRoot);
  const output = `${laterDirectCall.stdout}${laterDirectCall.stderr}`;
  ok('35 een latere directe aanroep (s.betas) upgrade een items-only origin naar volledige toegang',
    laterDirectCall.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(laterDirectCallRoot, { recursive: true, force: true });
}

const forwardedParamRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'function inner(rows: any): void { rows[0].x = 2; }',
    'function outer(rows: any): void { const forwarded = rows; inner(forwarded); }',
    'export interface AlphaSlice { alphas: { x: number }[]; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alphas: [{ x: 1 }],',
    '  doIt: () => runtime.mutate(set, (s: any) => { outer(s.alphas); outer(s.betas); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { x: number }[]; }\n',
});
try {
  const forwardedParam = run(forwardedParamRoot);
  const output = `${forwardedParam.stdout}${forwardedParam.stderr}`;
  ok('36 een via een lokale variabele doorgestuurde parameter behoudt álle field-origins',
    forwardedParam.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(forwardedParamRoot, { recursive: true, force: true });
}

const copySlotWriteRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    rows[0] = { label: "y" };',
    '    rows.length = 0;',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const copySlotWrite = run(copySlotWriteRoot);
  ok('37 schrijven naar eigen slots van een slice()-kopie (rows[0] = …, rows.length = 0) is geen store-write',
    copySlotWrite.status === 0, `${copySlotWrite.stdout}${copySlotWrite.stderr}`.trim());
} finally {
  rmSync(copySlotWriteRoot, { recursive: true, force: true });
}

const copyItemAssignRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    const first = rows[0];',
    '    Object.assign(first, { label: "x" });',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const copyItemAssign = run(copyItemAssignRoot);
  const output = `${copyItemAssign.stdout}${copyItemAssign.stderr}`;
  ok('38 indexeren in een slice()-kopie geeft een origineel draft-item: Object.assign(first, …) wordt gemeld',
    copyItemAssign.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(copyItemAssignRoot, { recursive: true, force: true });
}

const destructureItemRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const { nested } = s.betas[0];',
    '    nested.x = 2;',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { nested: { x: number } }[]; }\n',
});
try {
  const destructureItem = run(destructureItemRoot);
  const output = `${destructureItem.stdout}${destructureItem.stderr}`;
  ok('39 destructuring van een draft-item (const { nested } = s.betas[0]) behoudt zijn field-origin',
    destructureItem.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(destructureItemRoot, { recursive: true, force: true });
}

const unrelatedMethodRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'const unrelated = { applyCalendarLibraryChange(_s: any, cb: (d: any) => void): void { cb({}); } };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { unrelated.applyCalendarLibraryChange(s, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const unrelatedMethod = run(unrelatedMethodRoot);
  ok('40 een losstaande methode met de naam applyCalendarLibraryChange is geen relaying-call',
    unrelatedMethod.status === 0, `${unrelatedMethod.stdout}${unrelatedMethod.stderr}`.trim());
} finally {
  rmSync(unrelatedMethodRoot, { recursive: true, force: true });
}

const aliasedRelayRoot = fixture({
  'src/state/calendarTasks.ts': 'export function applyCalendarLibraryChange(s: any, mutate: (s: any) => void): void { mutate(s); }\n',
  'src/state/slices/alphaSlice.ts': [
    "import { applyCalendarLibraryChange as relayCalendar } from '../calendarTasks';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { relayCalendar(s, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const aliasedRelay = run(aliasedRelayRoot);
  const output = `${aliasedRelay.stdout}${aliasedRelay.stderr}`;
  ok('41 de echte calendar-helper onder een import-alias (relayCalendar) wordt als relaying-call herkend',
    aliasedRelay.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(aliasedRelayRoot, { recursive: true, force: true });
}

const localCallbackRoot = fixture({
  'src/state/calendarTasks.ts': 'export function applyCalendarLibraryChange(s: any, mutate: (s: any) => void): void { mutate(s); }\n',
  'src/state/slices/alphaSlice.ts': [
    "import { applyCalendarLibraryChange } from '../calendarTasks';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => {',
    '    const update = (d: any) => { d.beta = 1; };',
    '    applyCalendarLibraryChange(s, update);',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const localCallback = run(localCallbackRoot);
  const output = `${localCallback.stdout}${localCallback.stderr}`;
  ok('42 een in een lokale variabele bewaarde callback wordt opgelost tot zijn functie en gevolgd',
    localCallback.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(localCallbackRoot, { recursive: true, force: true });
}

const shadowedFactoryRoot = fixture({
  'src/state/slices/aaaSlice.ts': [
    'export function make() { return { notRuntime: 1 }; }',
  ].join('\n'),
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'interface Deps { runtime: StoreRuntime }',
    'function make({ runtime }: Deps) { return { runtime }; }',
    'type Shared = ReturnType<typeof make>;',
    'function work(shared: Shared, set: any): void {',
    '  const { runtime } = shared;',
    '  runtime.mutate(set, (s: any) => { s.beta = 1; });',
    '}',
    'export interface AlphaSlice { alpha: number; work: (shared: Shared) => void; }',
    'export const createAlphaSlice = () => ({ alpha: 0, work }),',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const shadowedFactory = run(shadowedFactoryRoot);
  const output = `${shadowedFactory.stdout}${shadowedFactory.stderr}`;
  ok('43 ReturnType<typeof make> resolvet de make in het eigen bestand, niet de eerste in alfabetische volgorde',
    shadowedFactory.status !== 0 && output.includes("'beta'"), output.trim());
} finally {
  rmSync(shadowedFactoryRoot, { recursive: true, force: true });
}

const inlineObjectAssignRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    Object.assign(rows[0], { label: "x" });',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const inlineObjectAssign = run(inlineObjectAssignRoot);
  const output = `${inlineObjectAssign.stdout}${inlineObjectAssign.stderr}`;
  ok('44 Object.assign(rows[0], …) inline muteert het gedeelde item en wordt gemeld',
    inlineObjectAssign.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(inlineObjectAssignRoot, { recursive: true, force: true });
}

const findOnCopyRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const rows = s.betas.slice();',
    '    const first = rows.find((r: any) => !!r);',
    '    first.label = "x";',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { label: string }[]; }\n',
});
try {
  const findOnCopy = run(findOnCopyRoot);
  const output = `${findOnCopy.stdout}${findOnCopy.stderr}`;
  ok('45 find() op een kopie geeft een gedeeld item: first.label = … wordt gemeld',
    findOnCopy.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(findOnCopyRoot, { recursive: true, force: true });
}

const nestedSliceCopyRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const children = s.betas[0].children.slice();',
    '    children.sort((a: any, b: any) => a.x - b.x);',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { children: { x: number }[] }[]; }\n',
});
try {
  const nestedSliceCopy = run(nestedSliceCopyRoot);
  ok('46 de buitenste slice() bepaalt: s.betas[0].children.slice() is een kopie, sort() is geen store-write',
    nestedSliceCopy.status === 0, `${nestedSliceCopy.stdout}${nestedSliceCopy.stderr}`.trim());
} finally {
  rmSync(nestedSliceCopyRoot, { recursive: true, force: true });
}

const mixedOriginCopyRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'function sortRows(rows: any): void { rows.sort(); }',
    'export interface AlphaSlice { alphas: { x: number }[]; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alphas: [{ x: 1 }],',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    sortRows(s.betas.slice());',
    '    sortRows(s.alphas);',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { x: number }[]; }\n',
});
try {
  const mixedOriginCopy = run(mixedOriginCopyRoot);
  ok('47 een direct argument op een eigen veld geeft de foreign kopie geen schrijftoegang (per-key tracking)',
    mixedOriginCopy.status === 0, `${mixedOriginCopy.stdout}${mixedOriginCopy.stderr}`.trim());
} finally {
  rmSync(mixedOriginCopyRoot, { recursive: true, force: true });
}

const forOfMultiOriginRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'function applyAll(rows: any): void { for (const row of rows) { row.x = 2; } }',
    'export interface AlphaSlice { alphas: { x: number }[]; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alphas: [{ x: 1 }],',
    '  doIt: () => runtime.mutate(set, (s: any) => { applyAll(s.alphas); applyAll(s.betas); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { x: number }[]; }\n',
});
try {
  const forOfMultiOrigin = run(forOfMultiOriginRoot);
  const output = `${forOfMultiOrigin.stdout}${forOfMultiOrigin.stderr}`;
  ok('48 een for-of binding krijgt álle field-origins van de helper-parameter',
    forOfMultiOrigin.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(forOfMultiOriginRoot, { recursive: true, force: true });
}

const destructureViaAliasRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const item = s.betas[0];',
    '    const { nested } = item;',
    '    nested.x = 2;',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { nested: { x: number } }[]; }\n',
});
try {
  const destructureViaAlias = run(destructureViaAliasRoot);
  const output = `${destructureViaAlias.stdout}${destructureViaAlias.stderr}`;
  ok('49 destructuring via een alias-identifier (const item = s.betas[0]; const { nested } = item) behoudt de origin',
    destructureViaAlias.status !== 0 && output.includes("'betas'"), output.trim());
} finally {
  rmSync(destructureViaAliasRoot, { recursive: true, force: true });
}

const restDestructureRoot = fixture({
  'src/state/slices/alphaSlice.ts': [
    'type StoreRuntime = { mutate(set: unknown, mutator: (s: any) => void): void };',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (runtime: StoreRuntime, set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => runtime.mutate(set, (s: any) => {',
    '    const { ...local } = s.betas[0];',
    '    local.x = 2;',
    '  }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { betas: { x: number; nested: { y: number } }[]; }\n',
});
try {
  const restDestructure = run(restDestructureRoot);
  ok('50 een rest-object (const { ...local } = s.betas[0]) is een fresh kopie: local.x = 2 is geen store-write',
    restDestructure.status === 0, `${restDestructure.stdout}${restDestructure.stderr}`.trim());
} finally {
  rmSync(restDestructureRoot, { recursive: true, force: true });
}

const shadowedRelayRoot = fixture({
  'src/state/calendarTasks.ts': 'export function applyCalendarLibraryChange(s: any, mutate: (s: any) => void): void { mutate(s); }\n',
  'src/state/slices/alphaSlice.ts': [
    "import { applyCalendarLibraryChange as relay } from '../calendarTasks';",
    'function relay(_s: any, cb: (d: any) => void): void { cb({}); }',
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { relay(s, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const shadowedRelay = run(shadowedRelayRoot);
  ok('51 een lokale functie die de import-alias shadowt is geen relaying-call',
    shadowedRelay.status === 0, `${shadowedRelay.stdout}${shadowedRelay.stderr}`.trim());
} finally {
  rmSync(shadowedRelayRoot, { recursive: true, force: true });
}

const freshFirstArgRoot = fixture({
  'src/state/calendarTasks.ts': 'export function applyCalendarLibraryChange(s: any, mutate: (s: any) => void): void { mutate(s); }\n',
  'src/state/slices/alphaSlice.ts': [
    "import { applyCalendarLibraryChange as relayCalendar } from '../calendarTasks';",
    'export interface AlphaSlice { alpha: number; doIt: () => void; }',
    'export const createAlphaSlice = (set: any) => ({',
    '  alpha: 0,',
    '  doIt: () => set((s: any) => { relayCalendar({ beta: 0 }, (d: any) => { d.beta = 1; }); }),',
    '});',
  ].join('\n'),
  'src/state/slices/betaSlice.ts': 'export interface BetaSlice { beta: number; }\n',
});
try {
  const freshFirstArg = run(freshFirstArgRoot);
  ok('52 de calendar-helper met een fresh object als eerste argument registreert de callback niet als draft',
    freshFirstArg.status === 0, `${freshFirstArg.stdout}${freshFirstArg.stderr}`.trim());
} finally {
  rmSync(freshFirstArgRoot, { recursive: true, force: true });
}

if (diffs.length === 0) {
  console.log(`OK: store-runtime-grenzen — ${checks} checks groen`);
} else {
  console.log(`XX store-runtime-grenzen — ${diffs.length} van ${checks} checks rood:`);
  for (const diff of diffs) console.log(`  - ${diff}`);
  process.exit(1);
}
checkVoltooid();
