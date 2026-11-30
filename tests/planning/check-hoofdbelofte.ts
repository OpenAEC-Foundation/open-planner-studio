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

function isThenableType(checker: Ts.TypeChecker, type: Ts.Type, node: Ts.Node): boolean {
  if (type.isUnionOrIntersection()) return type.types.some(t => isThenableType(checker, t, node));
  const then = checker.getPropertyOfType(type, 'then');
  if (!then) return false;
  return checker.getTypeOfSymbolAtLocation(then, node).getCallSignatures().length > 0;
}

function returnsThenable(checker: Ts.TypeChecker, type: Ts.Type, node: Ts.Node): boolean {
  if (type.isUnionOrIntersection()) return type.types.some(t => returnsThenable(checker, t, node));
  return type.getCallSignatures().some(sig => isThenableType(checker, sig.getReturnType(), node));
}

function outerParent(node: Ts.Node): { parent: Ts.Node; child: Ts.Node } {
  let child = node;
  while (ts.isParenthesizedExpression(child.parent)) child = child.parent;
  return { parent: child.parent, child };
}

function isAwaited(node: Ts.Node): boolean {
  const { parent, child } = outerParent(node);
  if (ts.isAwaitExpression(parent)) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === child && KETEN.has(parent.name.text)
    && ts.isCallExpression(parent.parent) && parent.parent.expression === parent) {
    return isAwaited(parent.parent);
  }
  return false;
}

function isPassedToUnawaitedCall(node: Ts.Node): boolean {
  const { parent, child } = outerParent(node);
  return (ts.isCallExpression(parent) || ts.isNewExpression(parent))
    && (parent.arguments ?? []).some(arg => arg === child) && !isAwaited(parent);
}

function isAssignment(node: Ts.Node): node is Ts.AssignmentExpression<Ts.AssignmentOperatorToken> {
  return ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
    && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
}

function isNameOfParent(node: Ts.Node): boolean {
  const parent = node.parent as Ts.Node & { name?: Ts.Node };
  return parent.name === node && !ts.isShorthandPropertyAssignment(parent);
}

function isSkipped(node: Ts.Node): boolean {
  return ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
    || ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node)
    || ts.isModuleDeclaration(node);
}

type Soort = 'belofte zonder await' | 'asynchrone functie als waarde';
interface Hit { line: number; soort: Soort; text: string }

function unawaitedThenables(program: Ts.Program, fileName: string): Hit[] {
  const source = program.getSourceFile(fileName);
  if (!source) return [];
  const checker = program.getTypeChecker();
  const hits: Hit[] = [];
  const hit = (node: Ts.Node, soort: Soort): void => {
    const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
    hits.push({ line: pos.line + 1, soort, text: node.getText(source).replace(/\s+/g, ' ').trim().slice(0, 160) });
  };
  const judge = (node: Ts.Expression): void => {
    if (ts.isParenthesizedExpression(node) || isNameOfParent(node) || isAssignment(node)) return;
    if (isAssignment(node.parent) && node.parent.left === node) return;
    const type = checker.getTypeAtLocation(node);
    if (isThenableType(checker, type, node)) {
      if (!isAwaited(node)) hit(node, 'belofte zonder await');
    } else if (isPassedToUnawaitedCall(node) && returnsThenable(checker, type, node)) {
      hit(node, 'asynchrone functie als waarde');
    }
  };
  const visitClass = (node: Ts.ClassLikeDeclaration): void => {
    node.heritageClauses?.forEach(visit);
    for (const member of node.members) {
      if (ts.isClassStaticBlockDeclaration(member)) visit(member.body);
      else if (ts.isPropertyDeclaration(member) && member.initializer
        && member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) visit(member.initializer);
    }
  };
  const visit = (node: Ts.Node): void => {
    if (isSkipped(node)) return;
    if (ts.isClassLike(node)) {
      if (ts.isClassExpression(node)) judge(node);
      visitClass(node);
      return;
    }
    if (ts.isFunctionLike(node)) {
      if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) judge(node);
      return;
    }
    if (ts.isExpression(node)) judge(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return hits;
}

const ZELFTESTS: ReadonlyArray<{ name: string; source: string; hit: boolean }> = [
  { name: 'zelftest: blote main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain();', hit: true },
  { name: 'zelftest: (main()); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\n(main());', hit: true },
  { name: 'zelftest: void (main()); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nvoid (main());', hit: true },
  { name: 'zelftest: void main(); wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nvoid main();', hit: true },
  { name: 'zelftest: main().then(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().then(() => {});', hit: true },
  { name: 'zelftest: main().catch(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().catch(() => {});', hit: true },
  { name: 'zelftest: main().finally(...) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nmain().finally(() => {});', hit: true },
  { name: 'zelftest: komma-reeks met losse main() wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nlet x = 0;\nx = 1, main();', hit: true },
  { name: 'zelftest: if (true) main() wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nif (true) main();', hit: true },
  { name: 'zelftest: main() in een blok wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\n{ main(); }', hit: true },
  { name: 'zelftest: main() in een for-lus wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nfor (let i = 0; i < 1; i++) main();', hit: true },
  { name: 'zelftest: main() in try wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\ntry { main(); } finally { }', hit: true },
  { name: 'zelftest: const p = main() zonder await wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nconst p = main();\nexport { p };', hit: true },
  { name: 'zelftest: const p = main(); await p; wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nconst p = main();\nawait p;', hit: true },
  { name: 'zelftest: main() als arraywaarde wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nawait Promise.all([main()]);', hit: true },
  { name: 'zelftest: main() in een voorwaardelijke expressie wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nawait (Math.random() > 2 ? main() : main());', hit: true },
  { name: 'zelftest: setTimeout(main) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nsetTimeout(main);', hit: true },
  { name: 'zelftest: .then(main) wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nPromise.resolve().then(main);', hit: true },
  { name: 'zelftest: async arrow als argument van een niet-afgewachte aanroep wordt gemarkeerd', source: 'export {};\nfunction neem(f: () => Promise<void>): void { void f; }\nneem(async () => {});', hit: true },
  { name: 'zelftest: async arrow als argument van een direct afgewachte aanroep passeert', source: 'export {};\nasync function neem(f: () => Promise<void>): Promise<void> { await f(); }\nawait neem(async () => {});', hit: false },
  { name: 'zelftest: p = main() zonder await wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nlet p: Promise<void> | undefined;\np = main();\nexport { p };', hit: true },
  { name: 'zelftest: async arrow als argument wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\n[1].forEach(async () => {});', hit: true },
  { name: 'zelftest: main() in een statisch klassenblok wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nclass A { static { main(); } }\nexport { A };', hit: true },
  { name: 'zelftest: main() als statische klassenwaarde wordt gemarkeerd', source: 'export {};\nasync function main(): Promise<void> {}\nclass A { static p = main(); }\nexport { A };', hit: true },
  { name: 'zelftest: await main(); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main();', hit: false },
  { name: 'zelftest: await (main()); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait (main());', hit: false },
  { name: 'zelftest: await main().catch(...) passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main().catch(() => {});', hit: false },
  { name: 'zelftest: await main().then(...).finally(...) passeert', source: 'export {};\nasync function main(): Promise<void> {}\nawait main().then(() => {}).finally(() => {});', hit: false },
  { name: 'zelftest: if (true) await main(); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nif (true) await main();', hit: false },
  { name: 'zelftest: const r = await main(); passeert', source: 'export {};\nasync function main(): Promise<void> {}\nconst r = await main();\nexport { r };', hit: false },
  { name: 'zelftest: main() binnen een functielichaam valt buiten de modulecode', source: 'export {};\nasync function main(): Promise<void> {}\nexport function f(): Promise<void> { return main(); }', hit: false },
  { name: 'zelftest: synchrone arrow als argument passeert', source: 'export {};\nasync function main(): Promise<void> {}\n[1].forEach(() => {});', hit: false },
  { name: 'zelftest: niet-async functie die een Promise teruggeeft wordt gemarkeerd', source: 'export {};\nfunction main(): Promise<void> { return new Promise(() => {}); }\nmain();', hit: true },
  { name: 'zelftest: async arrow als variabele, onafgewacht, wordt gemarkeerd', source: 'export {};\nconst main = async (): Promise<void> => {};\nmain();', hit: true },
  { name: 'zelftest: async arrow als variabele, afgewacht, passeert', source: 'export {};\nconst main = async (): Promise<void> => {};\nawait main();', hit: false },
  { name: 'zelftest: async IIFE wordt gemarkeerd', source: 'export {};\n(async () => {})();', hit: true },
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
    check(`${file}: elke belofte op moduleniveau loopt via een directe await`, hits.length === 0,
      hits.map(h => `regel ${h.line} (${h.soort}): ${h.text}`).join(' | '));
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
      check(t.name, (hits.length > 0) === t.hit, hits.map(h => `regel ${h.line} (${h.soort}): ${h.text}`).join(' | '));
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
