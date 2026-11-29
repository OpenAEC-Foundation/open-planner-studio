import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Ts from 'typescript';
const ts = createRequire(import.meta.url)('typescript') as typeof Ts;

const DIR = dirname(fileURLToPath(import.meta.url));
const KETEN = new Set(['then', 'catch', 'finally']);

let failures = 0;
let checks = 0;
function check(name: string, cond: boolean, detail = ''): void {
  checks++;
  if (cond) console.log(`OK ${name}`);
  else {
    failures++;
    console.error(`XX ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const isAsync = (node: Ts.Node): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.AsyncKeyword);

function asyncNames(source: Ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: Ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && isAsync(node)) names.add(node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
      && isAsync(node.initializer)) names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

interface Hit { line: number; text: string }

function unawaitedAsyncTopLevelCalls(fileName: string, text: string): Hit[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = asyncNames(source);
  const resolvesAsync = (start: Ts.Expression): boolean => {
    let e: Ts.Expression = start;
    for (;;) {
      if (ts.isParenthesizedExpression(e)) { e = e.expression; continue; }
      if (ts.isCallExpression(e)) { e = e.expression; continue; }
      if (ts.isPropertyAccessExpression(e) && KETEN.has(e.name.text)) { e = e.expression; continue; }
      break;
    }
    if (ts.isIdentifier(e)) return names.has(e.text);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return isAsync(e);
    return false;
  };
  const hits: Hit[] = [];
  for (const stmt of source.statements) {
    if (!ts.isExpressionStatement(stmt)) continue;
    let expr = stmt.expression;
    if (ts.isAwaitExpression(expr)) continue;
    if (ts.isVoidExpression(expr)) expr = expr.expression;
    if (!ts.isCallExpression(expr)) continue;
    if (!resolvesAsync(expr)) continue;
    const pos = source.getLineAndCharacterOfPosition(stmt.getStart(source));
    hits.push({ line: pos.line + 1, text: stmt.getText(source).replace(/\s+/g, ' ').trim().slice(0, 160) });
  }
  return hits;
}

const ZELFTESTS: ReadonlyArray<{ name: string; source: string; hit: boolean }> = [
  { name: 'zelftest: blote main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain();', hit: true },
  { name: 'zelftest: void main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nvoid main();', hit: true },
  { name: 'zelftest: main().then(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().then(() => {});', hit: true },
  { name: 'zelftest: main().catch(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().catch(() => {});', hit: true },
  { name: 'zelftest: main().finally(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().finally(() => {});', hit: true },
  { name: 'zelftest: async arrow als variabele wordt gemarkeerd', source: 'export {};\nconst main = async (): Promise<void> => {};\nmain();', hit: true },
  { name: 'zelftest: async IIFE wordt gemarkeerd', source: 'export {};\n(async () => {})();', hit: true },
  { name: 'zelftest: await main(); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main();', hit: false },
  { name: 'zelftest: await main().catch(...) passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main().catch(() => {});', hit: false },
  { name: 'zelftest: niet-async functie in dit bestand passeert', source: 'export {};\nfunction main(): void {}\nmain();', hit: false },
];

async function main(): Promise<void> {
  const files = readdirSync(DIR).filter(f => /^check-[A-Za-z0-9_-]+\.ts$/.test(f)).sort();
  check('er is minstens één check-*.ts', files.length > 0, `${files.length} bestanden`);
  let totalHits = 0;
  for (const file of files) {
    const hits = unawaitedAsyncTopLevelCalls(file, readFileSync(join(DIR, file), 'utf8'));
    totalHits += hits.length;
    check(`${file}: elke top-level aanroep van een async functie uit dit bestand is awaited`, hits.length === 0,
      hits.map(h => `regel ${h.line}: ${h.text}`).join(' | '));
  }
  for (const t of ZELFTESTS) {
    const hits = unawaitedAsyncTopLevelCalls('zelftest.ts', t.source);
    check(t.name, (hits.length > 0) === t.hit, hits.map(h => `regel ${h.line}: ${h.text}`).join(' | '));
  }
  const dir = mkdtempSync(join(tmpdir(), 'hoofdbelofte-'));
  try {
    const hangend = join(dir, 'hangend.mjs');
    writeFileSync(hangend, 'await new Promise(() => {});\n');
    const result = spawnSync(process.execPath, [hangend], { encoding: 'utf8' });
    check(`zelftest: Node exitcode bij een hangende top-level await is ongelijk nul (gezien: ${result.status ?? 'signaal'})`,
      result.status !== null && result.status !== 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failures > 0) {
    console.error(`hoofdbelofte: ${failures} van ${checks} proeven rood; ${totalHits} losse aanroep(en) over ${files.length} check-bestanden`);
    process.exitCode = 1;
  } else {
    console.log(`hoofdbelofte: ${checks}/${checks} groen; ${files.length} check-bestanden, ${totalHits} losse aanroep(en)`);
  }
}
await main();
