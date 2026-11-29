import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Ts from 'typescript';
const ts = createRequire(import.meta.url)('typescript') as typeof Ts;

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '..', '..');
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

function programOptions(): Ts.CompilerOptions {
  const configPath = join(ROOT, 'tsconfig.tests.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  });
  if (!parsed) throw new Error(`onleesbaar: ${configPath}`);
  parsed.options.configFilePath = configPath;
  return parsed.options;
}

function isThenable(checker: Ts.TypeChecker, node: Ts.Node): boolean {
  const visit = (type: Ts.Type): boolean => {
    if (type.isUnionOrIntersection()) return type.types.some(visit);
    const then = checker.getPropertyOfType(type, 'then');
    if (!then) return false;
    return checker.getTypeOfSymbolAtLocation(then, node).getCallSignatures().length > 0;
  };
  return visit(checker.getTypeAtLocation(node));
}

function unwrap(expr: Ts.Expression): Ts.Expression {
  let e = expr;
  for (;;) {
    if (ts.isParenthesizedExpression(e)) { e = e.expression; continue; }
    if (ts.isVoidExpression(e)) { e = e.expression; continue; }
    if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e)) { e = e.expression; continue; }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) { e = e.operand; continue; }
    break;
  }
  return e;
}

interface Hit { line: number; text: string }

function unawaitedThenables(program: Ts.Program, fileName: string): Hit[] {
  const source = program.getSourceFile(fileName);
  if (!source) return [];
  const checker = program.getTypeChecker();
  const hits: Hit[] = [];
  const visitExpr = (raw: Ts.Expression): void => {
    const expr = unwrap(raw);
    if (ts.isAwaitExpression(expr)) return;
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      visitExpr(expr.left);
      visitExpr(expr.right);
      return;
    }
    let thenable = isThenable(checker, expr);
    if (!thenable && ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)
      && KETEN.has(expr.expression.name.text)) {
      thenable = isThenable(checker, expr.expression.expression);
    }
    if (!thenable) return;
    const pos = source.getLineAndCharacterOfPosition(expr.getStart(source));
    hits.push({ line: pos.line + 1, text: expr.getText(source).replace(/\s+/g, ' ').trim().slice(0, 160) });
  };
  for (const stmt of source.statements) {
    if (!ts.isExpressionStatement(stmt)) continue;
    visitExpr(stmt.expression);
  }
  return hits;
}

const ZELFTESTS: ReadonlyArray<{ name: string; source: string; hit: boolean }> = [
  { name: 'zelftest: blote main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain();', hit: true },
  { name: 'zelftest: (main()); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\n(main());', hit: true },
  { name: 'zelftest: void (main()); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nvoid (main());', hit: true },
  { name: 'zelftest: niet-async functie die een Promise teruggeeft wordt gemarkeerd', source: 'export {};\nfunction main(): Promise<void> { return new Promise(() => {}); }\nmain();', hit: true },
  { name: 'zelftest: void main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nvoid main();', hit: true },
  { name: 'zelftest: main().then(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().then(() => {});', hit: true },
  { name: 'zelftest: main().catch(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().catch(() => {});', hit: true },
  { name: 'zelftest: main().finally(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().finally(() => {});', hit: true },
  { name: 'zelftest: async arrow als variabele wordt gemarkeerd', source: 'export {};\nconst main = async (): Promise<void> => {};\nmain();', hit: true },
  { name: 'zelftest: async IIFE wordt gemarkeerd', source: 'export {};\n(async () => {})();', hit: true },
  { name: 'zelftest: komma-reeks met blotende main() wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nlet x = 0;\nx = 1, main();', hit: true },
  { name: 'zelftest: await main(); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main();', hit: false },
  { name: 'zelftest: await (main()); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait (main());', hit: false },
  { name: 'zelftest: await main().catch(...) passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main().catch(() => {});', hit: false },
  { name: 'zelftest: niet-async functie zonder Promise passeert', source: 'export {};\nfunction main(): void {}\nmain();', hit: false },
];

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let fileArg: string | undefined;
  for (let i = 0; i < args.length; i++) if (args[i] === '--file') fileArg = args[i + 1];
  const options = programOptions();
  const targets = fileArg
    ? [resolve(fileArg)]
    : readdirSync(DIR).filter(f => /^check-[A-Za-z0-9_-]+\.ts$/.test(f)).sort().map(f => join(DIR, f));
  const mode = fileArg ? `gericht (${fileArg})` : 'volledig';
  check('er is minstens één doelbestand', targets.length > 0, `${targets.length} bestand(en)`);
  const program = ts.createProgram({ rootNames: targets, options });
  let totalHits = 0;
  for (const file of targets) {
    const hits = unawaitedThenables(program, file);
    totalHits += hits.length;
    check(`${file}: elke top-level thenable is awaited`, hits.length === 0,
      hits.map(h => `regel ${h.line}: ${h.text}`).join(' | '));
  }
  const dir = mkdtempSync(join(tmpdir(), 'hoofdbelofte-'));
  try {
    const roots = ZELFTESTS.map((t, i) => {
      const p = join(dir, `zelftest-${String(i).padStart(2, '0')}.ts`);
      writeFileSync(p, t.source);
      return p;
    });
    const selfProgram = ts.createProgram({ rootNames: roots, options });
    ZELFTESTS.forEach((t, i) => {
      const hits = unawaitedThenables(selfProgram, roots[i]);
      check(t.name, (hits.length > 0) === t.hit, hits.map(h => `regel ${h.line}: ${h.text}`).join(' | '));
    });
    const hangend = join(dir, 'hangend.mjs');
    writeFileSync(hangend, 'await new Promise(() => {});\n');
    const result = spawnSync(process.execPath, [hangend], { encoding: 'utf8' });
    check(`zelftest: Node exitcode bij een hangende top-level await is ongelijk nul (gezien: ${result.status ?? 'signaal'})`,
      result.status !== null && result.status !== 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failures > 0) {
    console.error(`hoofdbelofte ${mode}: ${failures} van ${checks} proeven rood; ${totalHits} losse aanroep(en) over ${targets.length} bestand(en)`);
    process.exitCode = 1;
  } else {
    console.log(`hoofdbelofte ${mode}: ${checks}/${checks} groen; ${targets.length} bestand(en), ${totalHits} losse aanroep(en)`);
  }
}
await main();
