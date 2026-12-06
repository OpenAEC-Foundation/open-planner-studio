#!/usr/bin/env node
/*
 * Eenmalige analyse voor docs/onderhoudbaarheid/1326/components-engine-edges.md (issue #1326, item 15).
 * Classificeert alle value-edges src/components -> src/engine per binding:
 *   bestand:regel -> engine-module#symbol, en of het een read is (const / pure aanroep / ref)
 *   of een aanroep met side effects (timer, state/service-call, write-outer, arg-mutatie).
 * Purity is transitief: een engine-functie is 'effect' als haar eigen body (direct) hard effects
 * heeft; arg-mutaties van aangeroepen helpers propageren mee naar de geraakte parameter, tenzij de
 * caller een fresh allocatie (literal/new) of een als lokaal herkende waarde meegeeft — een
 * doorgestuurde parameter of een alias daarvan telt als caller-owned.
 * Lokale callable-aliases worden transitief opgelost: `const f = input.f ?? fallbackFn` analyseert
 * ook de ??-fallback (bv. defaultAutoFitYield -> requestIdleCallback/setTimeout in preferences.ts),
 * net als ?: -takken, arrow-initializers en module-scope aliases.
 * Referenties in type-positie (ts.isTypeNode) zijn compile-time erased en tellen als 'type-only',
 * los van de runtime value-edges.
 * Callback-gebruik (identifier als argument van een call/new, bv. `layouts.filter(isFilterOnlyLayout)`)
 * telt als invocatie (`callback@regel`): R2 dekt die mee; een reference naar een effectful callable die
 * aan directe call-analyse ontsnapt wordt conservatief als R2-ref gemarkeerd.
 * Ambient reads (localStorage/sessionStorage.getItem, document.cookie-lees, `new Date()`/`Date.now()`)
 * zijn géén effect maar worden wel gelogd (`read:...`); writes naar browser-opslag zijn WEL een effect.
 * De sectie `=== VIOLATIONS ===` drukt de gate-input af met volledige baseline-sleutels
 * `rule|file:line|module#symbol|call-site` — excepties worden pas toegepast NADAT alle regels
 * (R1-R4) hun violaties hebben verzameld, dus één baseline-sleutel dekt nooit een andere binding
 * op dezelfde importregel. R1 emit per runtime-importdeclaratie (bestand+module+regel).
 * `import type`-declaraties zijn erased en leveren geen runtime-rij op. Module-evaluatie (R1)
 * analyseert ook top-level writes en calls naar module-lokale helpers of src-imports, met dezelfde
 * ambient-read/write-classificatie als de functie-analyse. Namespace-gebruik wordt per aangeroepen
 * member geclassificeerd; R3 checkt de geresolvede constructor per `new`-site (named én namespace).
 * Round 3: inline type-specifiers (`import { type X }`) zijn erased; propagated mutaties resolven
 * een lokale alias naar de oorspronkelijke parameter; spread-kopieën (`{ …input }`) zijn geen fresh
 * data; de alias-cycle-guard is per binding (bestand@naam); concise arrow bodies analyseren vanaf de
 * body-expressie; returned-effects bij module-evaluatie alleen bij directe invocatie; occurrence-suffix
 * `#n` wordt van member-namen gestript; module-evaluatie resolvet de aangeroepen member (static call
 * draait geen ctor) en meldt writes via geïmporteerde objecten (`module-eval-*:import:…`); R1 krijgt
 * per importdeclaratie een eigen occurrence-id (`evaluate#2`).
 * Run: node docs/onderhoudbaarheid/1326/components-engine-edges-analyse.mjs [--root <repo>] [--markdown]
 */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  location, parse, pathsFor, repositoryRoot, sourceFiles, ts, valueBindings, withoutExtension,
} from '../../../scripts/lib/ts-imports.mjs';

const root = repositoryRoot('components-engine-edges-analyse.mjs', resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
const asMarkdown = process.argv.includes('--markdown');
const { ownPath, normalizedModule } = pathsFor(root);
const srcPrefix = withoutExtension(resolve(root, 'src'));
const enginePrefix = `${srcPrefix}/engine/`;
const statePrefix = `${srcPrefix}/state/`;
const servicesPrefix = `${srcPrefix}/services/`;
const componentsRoot = resolve(root, 'src/components');

const srcFiles = sourceFiles(resolve(root, 'src'));
const moduleFile = new Map();
for (const f of srcFiles) {
  const m = withoutExtension(f);
  moduleFile.set(m, f);
  if (m.endsWith('/index')) moduleFile.set(m.slice(0, -'/index'.length), f);
}
function fileForModule(module) {
  return moduleFile.get(module) ?? null;
}

const astCache = new Map();
function moduleAst(module) {
  if (astCache.has(module)) return astCache.get(module);
  const file = fileForModule(module);
  const entry = file ? { file, sf: parse(file) } : null;
  astCache.set(module, entry);
  return entry;
}

function moduleImportsOf(entry) {
  if (entry._imports) return entry._imports;
  const map = new Map();
  for (const st of entry.sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const m = normalizedModule(entry.file, st.moduleSpecifier.text);
    for (const b of valueBindings(st.importClause)) map.set(b.local, { module: m, imported: b.imported, ns: b.imported === '*' });
  }
  entry._imports = map;
  return map;
}

const ASSIGN_TOKENS = new Set([
  ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.AsteriskAsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.PercentEqualsToken, ts.SyntaxKind.LessThanLessThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanEqualsToken, ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.AmpersandEqualsToken, ts.SyntaxKind.BarEqualsToken, ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const MUT_VERB = /^(set|add|remove|delete|insert|update|apply|mutate|commit|start|push|splice|clear|reset|write|save|store|dispatch|emit|publish|dissolve|link|unlink|move|place|drop|drag|split|merge|seal|open|close|load|edit|assign|request|cancel|abort|begin)/i;
const TIMER_GLOBALS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask']);
const CANCEL_GLOBALS = new Set(['clearTimeout', 'clearInterval', 'cancelAnimationFrame', 'cancelIdleCallback']);
const IO_GLOBALS = new Set(['console']);
const BENIGN_GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Map', 'Set', 'WeakMap', 'Promise', 'RegExp', 'Error', 'Intl', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat', 'isNaN', 'structuredClone', 'URL', 'URLSearchParams', 'getComputedStyle', 'btoa', 'atob', 'performance', 'crypto', 'matchMedia', 'escape', 'unescape', 'Float64Array', 'Float32Array', 'Int32Array', 'Int16Array', 'Int8Array', 'Uint32Array', 'Uint16Array', 'Uint8Array', 'Uint8ClampedArray', 'BigInt64Array', 'BigUint64Array', 'DataView', 'ArrayBuffer', 'SharedArrayBuffer', 'Symbol', 'WeakRef', 'FinalizationRegistry']);

function rootIdentifier(expr) {
  let cur = expr;
  while (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur) || ts.isCallExpression(cur)
      || ts.isNonNullExpression(cur) || ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur)
      || ts.isTypeAssertionExpression(cur) || ts.isAwaitExpression(cur)) {
    cur = cur.expression;
  }
  if (ts.isIdentifier(cur) || ts.isPrivateIdentifier(cur)) return cur.text;
  if (cur.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  return null;
}

function collectLocals(fnNode) {
  const locals = new Set();
  for (const p of fnNode.parameters ?? []) {
    const walkPattern = (n) => {
      if (ts.isIdentifier(n)) locals.add(n.text);
      else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach(el => ts.isBindingElement(el) && walkPattern(el.name));
    };
    walkPattern(p.name);
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) locals.add(node.name.text);
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) locals.add(node.name.text);
    else if (ts.isParameter(node) && ts.isIdentifier(node.name)) locals.add(node.name.text);
    else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) locals.add(node.name.text);
    else if (ts.isCatchClause(node) && node.variableDeclaration?.name && ts.isIdentifier(node.variableDeclaration.name)) locals.add(node.variableDeclaration.name.text);
    ts.forEachChild(node, visit);
  }
  if (fnNode.body) ts.forEachChild(fnNode.body, visit);
  return locals;
}

function locallyCreatedInitializer(fnNode, name) {
  let init = null;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) init = node.initializer ?? init;
    ts.forEachChild(node, visit);
  }
  if (fnNode.body) ts.forEachChild(fnNode.body, visit);
  return init;
}

function moduleInitializer(entry, name) {
  for (const st of entry.sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return d.initializer ?? null;
      }
    }
  }
  return null;
}

function localFunctionDecl(fnNode, name) {
  let found = null;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.name.text === name) found = node;
    ts.forEachChild(node, visit);
  }
  if (fnNode.body) ts.forEachChild(fnNode.body, visit);
  return found;
}

function inTypePosition(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isTypeNode(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

const moduleLocalsCache = new Map();
function moduleLocals(entry) {
  if (moduleLocalsCache.has(entry.file)) return moduleLocalsCache.get(entry.file);
  const names = new Set(moduleImportsOf(entry).keys());
  for (const st of entry.sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) names.add(st.name.text);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
    }
  }
  moduleLocalsCache.set(entry.file, names);
  return names;
}

const declCache = new Map();
function resolveExport(module, name, seen = new Set()) {
  const key = `${module}#${name}`;
  if (declCache.has(key)) return declCache.get(key);
  if (seen.has(key)) return null;
  seen.add(key);
  const entry = moduleAst(module);
  let result = null;
  if (entry) {
    result = resolveInSourceFile(entry, name, seen) ?? resolveLocal(entry, name, seen);
  }
  declCache.set(key, result);
  return result;
}

function resolveInSourceFile(entry, name, seen) {
  for (const st of entry.sf.statements) {
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
    const isExport = !!mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = !!mods?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) {
      if ((isExport && st.name.text === name) || (isDefault && name === 'default')) {
        return { entry, node: st, kind: ts.isFunctionDeclaration(st) ? 'function' : 'class' };
      }
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name && (isExport || true)) {
          if (isExport) return { entry, node: d, kind: 'var', init: d.initializer };
        }
      }
    } else if (ts.isExportDeclaration(st)) {
      const clause = st.exportClause;
      if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = normalizedModule(entry.file, st.moduleSpecifier.text);
        if (!clause) {
          const r = resolveExport(target, name, seen);
          if (r) return r;
        } else if (ts.isNamedExports(clause)) {
          for (const el of clause.elements) {
            if (el.name.text === name) {
              return resolveExport(target, (el.propertyName ?? el.name).text, seen);
            }
          }
        }
      } else if (clause && ts.isNamedExports(clause)) {
        for (const el of clause.elements) {
          if (el.name.text === name) {
            const localName = (el.propertyName ?? el.name).text;
            const imp = moduleImportsOf(entry).get(localName);
            if (imp && !imp.ns) return resolveExport(imp.module, imp.imported, seen);
            return resolveLocal(entry, localName, seen);
          }
        }
      }
    }
  }
  return null;
}

function resolveLocal(entry, name, seen = new Set()) {
  const key = `${entry.file}@${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const imp = moduleImportsOf(entry).get(name);
  if (imp) {
    if (imp.ns) return { entry, kind: 'namespace', nsModule: imp.module };
    return resolveExport(imp.module, imp.imported, seen);
  }
  for (const st of entry.sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === name) {
      return { entry, node: st, kind: ts.isFunctionDeclaration(st) ? 'function' : 'class' };
    }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return { entry, node: d, kind: 'var', init: d.initializer };
      }
    }
  }
  return null;
}

const ARG_KINDS = new Set(['mutates-arg', 'incdec-arg', 'delete']);
const purityCache = new Map();
const inProgress = new Set();
const aliasProgress = new Set();

function analyzeFnLike(entry, fnNode, closure) {
  const key = `${entry.file}#${fnNode.getStart(entry.sf)}${closure ? '+c' : ''}`;
  if (purityCache.has(key)) return purityCache.get(key);
  if (inProgress.has(key)) return { purity: 'pure', effects: [], reads: [], benign: ['recursion'] };
  inProgress.add(key);
  const locals = collectLocals(fnNode);
  if (closure) for (const n of closure) locals.add(n);
  locals.add('this');
  const paramNames = new Set();
  for (const p of fnNode.parameters ?? []) {
    const walkPattern = (n) => {
      if (ts.isIdentifier(n)) paramNames.add(n.text);
      else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach(el => ts.isBindingElement(el) && walkPattern(el.name));
    };
    walkPattern(p.name);
  }
  if (closure) for (const n of closure) paramNames.add(n);
  const imports = moduleImportsOf(entry);
  const effects = [];
  const reads = [];
  const benign = [];
  const deferred = [];
  const returnedFx = [];
  const notArg = (e) => !ARG_KINDS.has(e.split(':')[0]);
  function isKnownLocalArg(arg, seen = new Set()) {
    if (!arg) return false;
    if (ts.isObjectLiteralExpression(arg)) return !arg.properties.some(p => ts.isSpreadAssignment(p));
    if (ts.isArrayLiteralExpression(arg)) return !arg.elements.some(e => ts.isSpreadElement(e));
    if (ts.isNewExpression(arg)) return true;
    if (ts.isIdentifier(arg)) {
      if (paramNames.has(arg.text)) return false;
      if (seen.has(arg.text)) return true;
      seen.add(arg.text);
      if (locals.has(arg.text)) {
        const init = locallyCreatedInitializer(fnNode, arg.text);
        if (init && ts.isIdentifier(init)) return isKnownLocalArg(init, seen);
        return true;
      }
      return false;
    }
    return false;
  }
  function mergeCalleeEffects(a, calleeFn, callNode, prefix) {
    for (const e of a.effects ?? []) {
      const m = e.match(/(propagated-)?(mutates-arg|incdec-arg):([^]*)$/);
      if (m && calleeFn) {
        const kind = m[2];
        const rest = m[3];
        const lt = rest.indexOf('<-');
        let target = lt >= 0 ? rest.slice(lt + 2) : rest;
        const params = calleeFn.parameters ?? [];
        let idx = -1;
        for (let hop = 0; hop < 5 && idx === -1; hop++) {
          for (let i = 0; i < params.length; i++) {
            let found = false;
            const walk = (n) => {
              if (ts.isIdentifier(n)) { if (n.text === target) found = true; }
              else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach(el => ts.isBindingElement(el) && walk(el.name));
            };
            walk(params[i].name);
            if (found) { idx = i; break; }
          }
          if (idx !== -1) break;
          const init = locallyCreatedInitializer(calleeFn, target);
          if (init && ts.isIdentifier(init)) target = init.text;
          else break;
        }
        const arg = idx >= 0 && callNode?.arguments ? callNode.arguments[idx] : undefined;
        if (arg === undefined || isKnownLocalArg(arg)) continue;
        const argRoot = ts.isIdentifier(arg) ? arg.text : (rootIdentifier(arg) ?? 'expr');
        effects.push(`${prefix}propagated-${kind}:${target}<-${argRoot}`);
        continue;
      }
      const kind = e.split(':')[0];
      if (ARG_KINDS.has(kind)) continue;
      effects.push(`${prefix}${e}`);
    }
    for (const x of a.reads ?? []) reads.push(`${prefix}${x}`);
    const immediatelyInvoked = !!callNode?.parent && ts.isCallExpression(callNode.parent) && callNode.parent.expression === callNode;
    if (immediatelyInvoked) {
      for (const e of a.returnedFx ?? []) effects.push(`${prefix}returned: ${e}`);
    }
  }
  function initAliasEffects(init, seen, fromModule) {
    if (!init) return [];
    let node = init;
    while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
        || ts.isTypeAssertionExpression(node) || ts.isAwaitExpression(node)) node = node.expression;
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (seen.has(name)) return [];
      seen.add(name);
      const imp = imports.get(name);
      if (imp && !imp.ns) {
        const r = resolveExport(imp.module, imp.imported);
        if (r) { const a = analyzeResolved(r); for (const x of a.reads ?? []) reads.push(`via ${name}: ${x}`); return a.effects.filter(notArg); }
        return [`call-unresolved:${imp.module.slice(srcPrefix.length + 1)}#${imp.imported}`];
      }
      if (locals.has(name) && !paramNames.has(name)) {
        const inner = locallyCreatedInitializer(fnNode, name);
        if (inner) return initAliasEffects(inner, seen, false);
        const fnDecl = localFunctionDecl(fnNode, name);
        if (fnDecl) { const a = analyzeFnLike(entry, fnDecl, collectLocals(fnNode)); for (const x of a.reads ?? []) reads.push(`via ${name}: ${x}`); return a.effects.filter(notArg); }
        return initAliasEffects(moduleInitializer(entry, name), seen, true);
      }
      const local = resolveLocal(entry, name);
      if (local?.kind === 'function') { const a = analyzeResolved(local); for (const x of a.reads ?? []) reads.push(`via ${name}: ${x}`); return a.effects.filter(notArg); }
      if (local?.kind === 'var') return initAliasEffects(local.init, seen, true);
      return [];
    }
    if (ts.isBinaryExpression(node)
        && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind)) {
      return [...initAliasEffects(node.left, seen, fromModule), ...initAliasEffects(node.right, seen, fromModule)];
    }
    if (ts.isConditionalExpression(node)) {
      return [...initAliasEffects(node.whenTrue, seen, fromModule), ...initAliasEffects(node.whenFalse, seen, fromModule)];
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      if (!fromModule) return [];
      const a = analyzeFnLike(entry, node, moduleLocals(entry));
      for (const x of a.reads ?? []) reads.push(`via arrow-init: ${x}`);
      return a.effects.filter(notArg);
    }
    if (ts.isCallExpression(node)) {
      const before = effects.length;
      classifyCallee(node.expression, node);
      return effects.slice(before);
    }
    return [];
  }
  function aliasEffects(name) {
    const inner = locallyCreatedInitializer(fnNode, name);
    if (!inner) {
      const fnDecl = localFunctionDecl(fnNode, name);
      if (fnDecl) return analyzeFnLike(entry, fnDecl, collectLocals(fnNode)).effects.filter(notArg);
    }
    const scopeKey = inner ? `${entry.file}#${fnNode.getStart(entry.sf)}#${name}` : `${entry.file}#${name}`;
    if (aliasProgress.has(scopeKey)) return [];
    aliasProgress.add(scopeKey);
    const out = initAliasEffects(inner ?? moduleInitializer(entry, name), new Set([name]), inner ? false : true);
    aliasProgress.delete(scopeKey);
    return out;
  }
  function classifyCallee(callee, node) {
    if (ts.isPropertyAccessExpression(callee)) {
      const ambRoot = rootIdentifier(callee);
      if (ambRoot && !locals.has(ambRoot)) {
        if (ambRoot === 'localStorage' || ambRoot === 'sessionStorage') {
          if (callee.name.text === 'getItem') { reads.push(`read:browser-settings:${ambRoot}.getItem`); return; }
          effects.push(`write:browser-settings:${ambRoot}.${callee.name.text}`);
          return;
        }
        if (ambRoot === 'Date' && callee.name.text === 'now') { reads.push('read:clock:Date.now()'); return; }
        if (ambRoot === 'document' && callee.name.text === 'cookie') { reads.push('read:browser-settings:document.cookie'); return; }
      }
    }
    const rootName = rootIdentifier(callee);
    if (!rootName) return;
    if (rootName?.startsWith('#')) return;
    if (locals.has(rootName)) {
      const isParam = paramNames.has(rootName);
      if (ts.isPropertyAccessExpression(callee)) {
        let chainHasCache = /cache/i.test(callee.name.text);
        let cur = callee.expression;
        while (ts.isPropertyAccessExpression(cur)) { if (/cache/i.test(cur.name.text)) chainHasCache = true; cur = cur.expression; }
        if (chainHasCache && ['set', 'add', 'delete', 'clear'].includes(callee.name.text)) { benign.push(`cache:${rootName}.${callee.name.text}`); return; }
        if (['set', 'setState', 'update', 'dispatch', 'emit', 'publish'].includes(callee.name.text)) {
          if (/cache|map|registry|index|byId|lookup/i.test(rootName)) benign.push(`cache:${rootName}.${callee.name.text}`);
          else if (isParam) effects.push(`store-call:${callee.name.text}(${rootName})`);
        }
        if (['set', 'add', 'delete'].includes(callee.name.text) && /cache|map|registry|index|byId|lookup/i.test(rootName)) benign.push(`cache:${rootName}.${callee.name.text}`);
        if (/cache/i.test(callee.name.text)) benign.push(`cache-prop:${rootName}.${callee.name.text}`);
      } else if (!isParam) {
        for (const e of aliasEffects(rootName)) {
          if (!effects.some(x => x === e || x.endsWith(`: ${e}`))) effects.push(`via-alias ${rootName}: ${e}`);
        }
      }
      return;
    }
    if (BENIGN_GLOBALS.has(rootName)) return;
    if (TIMER_GLOBALS.has(rootName) || CANCEL_GLOBALS.has(rootName)) { effects.push(`timer:${rootName}`); return; }
    if (IO_GLOBALS.has(rootName)) { benign.push(`io:${rootName}`); return; }
    const imp = imports.get(rootName);
    if (imp) {
      if (!imp.module.startsWith(srcPrefix)) { benign.push(`pkg:${imp.module}#${imp.imported}`); return; }
      if (imp.module.startsWith(statePrefix)) {
        effects.push(`call:${imp.module.slice(srcPrefix.length + 1)}#${imp.imported}`);
        return;
      }
      if (imp.module.startsWith(servicesPrefix)) {
        if (MUT_VERB.test(imp.imported)) effects.push(`call-svc-verb:${imp.imported}`);
        else benign.push(`call-svc:${imp.imported}`);
        return;
      }
      if (imp.ns) {
        if (ts.isPropertyAccessExpression(callee)) {
          const r = resolveExport(imp.module, callee.name.text);
          if (r) { const a = analyzeResolved(r); mergeCalleeEffects(a, r.kind === 'function' ? r.node : null, node, `via ${callee.name.text}: `); }
        }
        return;
      }
      const r = resolveExport(imp.module, imp.imported);
      if (r) {
        const a = analyzeResolved(r);
        mergeCalleeEffects(a, r.kind === 'function' ? r.node : null, node, `via ${imp.imported}: `);
        return;
      }
      effects.push(`call-unresolved:${imp.module.slice(srcPrefix.length + 1)}#${imp.imported}`);
      return;
    }
    const local = resolveLocal(entry, rootName);
    if (local && local.kind !== 'namespace') {
      const a = analyzeResolved(local);
      mergeCalleeEffects(a, local.kind === 'function' ? local.node : null, node, `via-local ${rootName}: `);
      return;
    }
    if (!ts.isPropertyAccessExpression(callee)) {
      if (!BENIGN_GLOBALS.has(rootName)) effects.push(`call-global-unknown:${rootName}`);
    }
  }
  function visit(node) {
    if (node !== fnNode && (ts.isFunctionExpression(node) || ts.isArrowFunction(node))
        && node.parent && ts.isReturnStatement(node.parent)) {
      deferred.push(`returned-callback@${location(entry.sf, node)}`);
      const a = analyzeFnLike(entry, node, [...collectLocals(fnNode)]);
      for (const e of a.effects ?? []) {
        const k = e.split(':')[0];
        if (!ARG_KINDS.has(k) && !k.startsWith('propagated-')) returnedFx.push(e);
      }
      return;
    }
    if (ts.isBinaryExpression(node) && ASSIGN_TOKENS.has(node.operatorToken.kind)) {
      const lhs = node.left;
      const rootName = rootIdentifier(lhs);
      if (rootName && !locals.has(rootName)) {
        const imp = imports.get(rootName);
        const local = imp ? null : resolveLocal(entry, rootName);
        if (local?.kind === 'var' && local.init && (ts.isNewExpression(local.init) || ts.isObjectLiteralExpression(local.init))) {
          if (ts.isNewExpression(local.init) && ['Map', 'Set', 'WeakMap'].includes(local.init.expression.getText(entry.sf))) benign.push(`cache:${rootName}`);
          else benign.push(`module-state:${rootName}`);
        } else if (ts.isPropertyAccessExpression(lhs) && rootName === 'document' && lhs.name.text === 'cookie') {
          effects.push('write:browser-settings:document.cookie');
        } else {
          effects.push(`write-outer:${rootName}`);
        }
      } else if (rootName && paramNames.has(rootName) && !ts.isIdentifier(lhs)) {
        effects.push(`mutates-arg:${rootName}`);
      }
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
        && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      const rootName = rootIdentifier(node.operand);
      if (rootName && !locals.has(rootName)) effects.push(`incdec-outer:${rootName}`);
      else if (rootName && paramNames.has(rootName) && !ts.isIdentifier(node.operand)) effects.push(`incdec-arg:${rootName}`);
    } else if (ts.isDeleteExpression(node)) {
      const rootName = rootIdentifier(node.expression);
      if (rootName && (paramNames.has(rootName) || !locals.has(rootName))) effects.push(`delete:${rootName}`);
    } else if (ts.isCallExpression(node)) {
      classifyCallee(node.expression, node);
    } else if (ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'Date' && (!node.arguments || node.arguments.length === 0)) {
        reads.push('read:clock:new Date()');
      }
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'cookie'
        && rootIdentifier(node) === 'document' && !locals.has('document')) {
      const p = node.parent;
      const asCallee = !!p && ts.isCallExpression(p) && p.expression === node;
      const asWriteLhs = !!p && ts.isBinaryExpression(p) && ASSIGN_TOKENS.has(p.operatorToken.kind) && p.left === node;
      if (!asCallee && !asWriteLhs) reads.push('read:browser-settings:document.cookie');
    }
    ts.forEachChild(node, visit);
  }
  for (const p of fnNode.parameters ?? []) if (p.initializer) visit(p.initializer);
  if (fnNode.body) {
    if (ts.isBlock(fnNode.body)) ts.forEachChild(fnNode.body, visit);
    else visit(fnNode.body);
  }
  inProgress.delete(key);
  const result = effects.length
    ? { purity: 'effect', effects: [...new Set(effects)], reads: [...new Set(reads)], benign: [...new Set(benign)], deferred: [...new Set(deferred)], returnedFx: [...new Set(returnedFx)] }
    : { purity: 'pure', effects: [], reads: [...new Set(reads)], benign: [...new Set(benign)], deferred: [...new Set(deferred)], returnedFx: [...new Set(returnedFx)] };
  purityCache.set(key, result);
  return result;
}

function resolveCallableTarget(entry, init, seen = new Set()) {
  if (!init) return null;
  let node = init;
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
      || ts.isTypeAssertionExpression(node) || ts.isAwaitExpression(node)) node = node.expression;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return { entry, node };
  if (ts.isIdentifier(node)) {
    const local = resolveLocal(entry, node.text, seen);
    if (!local) return null;
    if (local.kind === 'function') return { entry: local.entry, node: local.node };
    if (local.kind === 'var') return resolveCallableTarget(local.entry, local.init, seen);
    return null;
  }
  return null;
}

function analyzeResolved(res) {
  if (res.kind === 'function') return analyzeFnLike(res.entry, res.node);
  if (res.kind === 'var') {
    const init = res.init;
    if (!init) return { purity: 'unknown', effects: ['let-no-init'], reads: [] };
    const callable = resolveCallableTarget(res.entry, init);
    if (callable) return analyzeFnLike(callable.entry, callable.node);
    return { purity: 'const', effects: [], reads: [] };
  }
  if (res.kind === 'class') {
    let effects = [];
    const reads = [];
    for (const member of res.node.members) {
      if (ts.isConstructorDeclaration(member) && member.body) {
        const a = analyzeFnLike(res.entry, member);
        effects.push(...a.effects);
        reads.push(...a.reads ?? []);
      }
    }
    return effects.length
      ? { purity: 'effect', effects, reads }
      : { purity: 'pure', effects: [], reads };
  }
  return { purity: 'unknown', effects: ['unresolved-kind'], reads: [] };
}

function symbolNature(module, name) {
  const res = resolveExport(module, name);
  if (!res) return { kind: 'unresolved', callable: false, purity: 'unknown', effects: ['unresolved-export'], reads: [] };
  const a = analyzeResolved(res);
  const callable = res.kind === 'var' && !!res.init && !!resolveCallableTarget(res.entry, res.init);
  return { kind: res.kind, callable, purity: a.purity, effects: a.effects ?? [], reads: a.reads ?? [], benign: a.benign ?? [] };
}

function usageInFile(sf, local, isNamespace) {
  const calls = [];
  const news = [];
  const callbacks = [];
  let refs = 0;
  const refLines = [];
  let typeRefs = 0;
  const typeRefLines = [];
  const occurrence = new Map();
  const site = (loc) => {
    const n = (occurrence.get(loc) ?? 0) + 1;
    occurrence.set(loc, n);
    return n > 1 ? `${loc}#${n}` : loc;
  };
  function visit(node, parent) {
    if (ts.isIdentifier(node) && node.text === local) {
      const isImport = parent && (ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent) || ts.isImportClause(parent));
      const isPropName = parent && ts.isPropertyAccessExpression(parent) && parent.name === node;
      const isDecl = parent && ((ts.isVariableDeclaration(parent) && parent.name === node)
        || (ts.isParameter(parent) && parent.name === node)
        || ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name === node)
        || (ts.isBindingElement(parent) && parent.name === node));
      const isJsxAttrName = parent && ts.isJsxAttribute(parent) && parent.name === node;
      const isObjKey = parent && ts.isPropertyAssignment(parent) && parent.name === node
        && !ts.isShorthandPropertyAssignment(parent);
      if (isImport || isPropName || isDecl || isJsxAttrName || isObjKey) return;
      if (parent && ts.isCallExpression(parent) && parent.expression === node) {
        calls.push(site(location(sf, parent)));
        return;
      }
      if (parent && ts.isNewExpression(parent) && parent.expression === node) {
        news.push(site(location(sf, parent)));
        return;
      }
      if (parent && (ts.isCallExpression(parent) || ts.isNewExpression(parent))
          && parent.arguments && parent.arguments.some(a => a === node)) {
        callbacks.push(site(location(sf, parent)));
        return;
      }
      if (isNamespace && parent && ts.isPropertyAccessExpression(parent) && parent.expression === node) {
        const gp = parent.parent;
        if (gp && ts.isCallExpression(gp) && gp.expression === parent) {
          calls.push(site(`${location(sf, gp)}:${parent.name.text}`));
          return;
        }
        if (gp && ts.isNewExpression(gp) && gp.expression === parent) {
          news.push(site(`${location(sf, gp)}:${parent.name.text}`));
          return;
        }
        if (gp && (ts.isCallExpression(gp) || ts.isNewExpression(gp))
            && gp.arguments && gp.arguments.some(a => a === parent)) {
          callbacks.push(site(`${location(sf, gp)}:${parent.name.text}`));
          return;
        }
      }
      if (inTypePosition(node)) {
        typeRefs += 1;
        typeRefLines.push(location(sf, node));
      } else {
        refs += 1;
        refLines.push(location(sf, node));
      }
      return;
    }
    ts.forEachChild(node, c => visit(c, node));
  }
  ts.forEachChild(sf, n => visit(n, null));
  return { calls, news, callbacks, refs, refLines, typeRefs, typeRefLines };
}

const moduleEvalCache = new Map();
function moduleEvaluateEffects(module) {
  if (moduleEvalCache.has(module)) return moduleEvalCache.get(module);
  const entry = moduleAst(module);
  const effects = [];
  if (entry) {
    const localNames = moduleLocals(entry);
    const importNames = moduleImportsOf(entry);
    const ownLocals = new Set([...localNames].filter(n => !importNames.has(n)));
    function ambientCallFx(node) {
      const callee = node.expression;
      if (!ts.isPropertyAccessExpression(callee)) return null;
      const ambRoot = rootIdentifier(callee);
      if (!ambRoot || localNames.has(ambRoot) || importNames.has(ambRoot)) return null;
      if (ambRoot === 'localStorage' || ambRoot === 'sessionStorage') {
        if (callee.name.text === 'getItem') return { read: `read:browser-settings:${ambRoot}.getItem` };
        return { effect: `module-eval-write:browser-settings:${ambRoot}.${callee.name.text}` };
      }
      if (ambRoot === 'Date' && callee.name.text === 'now') return { read: 'read:clock:Date.now()' };
      if (ambRoot === 'document' && callee.name.text === 'cookie') return { read: 'read:browser-settings:document.cookie' };
      return null;
    }
    function calleeEffects(rootName, node) {
      let a = null;
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        const member = callee.name.text;
        const imp = importNames.get(rootName);
        if (imp && imp.module.startsWith(srcPrefix)) {
          if (imp.ns) {
            const r = resolveExport(imp.module, member);
            if (r) a = analyzeResolved(r);
          } else {
            const r = resolveExport(imp.module, imp.imported);
            if (r?.kind === 'class') {
              if (ts.isNewExpression(node)) a = analyzeResolved(r);
              else {
                const staticMember = r.node.members.find(m => ts.isMethodDeclaration(m) && m.name?.text === member
                  && (ts.getModifiers(m) ?? []).some(mod => mod.kind === ts.SyntaxKind.StaticKeyword));
                if (staticMember) a = analyzeFnLike(r.entry, staticMember);
                else a = { effects: [] };
              }
            } else if (r) a = analyzeResolved(r);
          }
        } else {
          const local = resolveLocal(entry, rootName);
          if (local?.kind === 'var' && local.init && ts.isObjectLiteralExpression(local.init)) {
            const prop = local.init.properties.find(p => ts.isPropertyAssignment(p)
              && p.name && ts.isIdentifier(p.name) && p.name.text === member);
            if (prop && (ts.isArrowFunction(prop.initializer) || ts.isFunctionExpression(prop.initializer))) {
              a = analyzeFnLike(entry, prop.initializer);
            } else a = { effects: [] };
          } else if (local && local.kind !== 'namespace') a = analyzeResolved(local);
        }
      } else if (localNames.has(rootName)) {
        const local = resolveLocal(entry, rootName);
        if (local && local.kind !== 'namespace') a = analyzeResolved(local);
      } else {
        const imp = importNames.get(rootName);
        if (imp && !imp.ns && imp.module.startsWith(srcPrefix)) {
          const r = resolveExport(imp.module, imp.imported);
          if (r) a = analyzeResolved(r);
        }
      }
      const out = [];
      for (const e of a?.effects ?? []) {
        const k = e.split(':')[0];
        if (!ARG_KINDS.has(k) && !k.startsWith('propagated-')) out.push(e);
      }
      const immediatelyInvoked = !!node.parent && ts.isCallExpression(node.parent) && node.parent.expression === node;
      if (immediatelyInvoked) for (const e of a?.returnedFx ?? []) out.push(`returned: ${e}`);
      return out;
    }
    function visitTop(node) {
      if (node !== entry.sf && (ts.isFunctionLike(node) || ts.isClassDeclaration(node))) return;
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const rootName = rootIdentifier(node.expression);
        if (rootName && rootName !== 'this') {
          const amb = ambientCallFx(node);
          if (amb) {
            if (amb.effect) effects.push(amb.effect);
          } else if (!localNames.has(rootName) && !importNames.has(rootName)) {
            if (TIMER_GLOBALS.has(rootName) || CANCEL_GLOBALS.has(rootName)) effects.push(`timer:${rootName}`);
            else if (!BENIGN_GLOBALS.has(rootName) && !IO_GLOBALS.has(rootName)) {
              effects.push(`${ts.isCallExpression(node) ? 'module-eval-call' : 'module-eval-new'}:${rootName}`);
            }
          } else {
            for (const e of calleeEffects(rootName, node)) effects.push(e);
          }
        }
      } else if (ts.isBinaryExpression(node) && ASSIGN_TOKENS.has(node.operatorToken.kind)) {
        const rootName = rootIdentifier(node.left);
        if (rootName && !ownLocals.has(rootName)) {
          if (importNames.has(rootName)) effects.push(`module-eval-write:import:${rootName}`);
          else if (rootName === 'localStorage' || rootName === 'sessionStorage') effects.push(`module-eval-write:browser-settings:${rootName}`);
          else if (node.left.kind === ts.SyntaxKind.PropertyAccessExpression && rootName === 'document' && node.left.name.text === 'cookie') effects.push('module-eval-write:browser-settings:document.cookie');
          else effects.push(`module-eval-write:${rootName}`);
        }
      } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
          && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
        const rootName = rootIdentifier(node.operand);
        if (rootName && !ownLocals.has(rootName)) {
          if (importNames.has(rootName)) effects.push(`module-eval-incdec:import:${rootName}`);
          else effects.push(`module-eval-incdec:${rootName}`);
        }
      } else if (ts.isDeleteExpression(node)) {
        const rootName = rootIdentifier(node.expression);
        if (rootName && !ownLocals.has(rootName)) {
          if (importNames.has(rootName)) effects.push(`module-eval-delete:import:${rootName}`);
          else effects.push(`module-eval-delete:${rootName}`);
        }
      }
      ts.forEachChild(node, visitTop);
    }
    for (const st of entry.sf.statements) visitTop(st);
  }
  moduleEvalCache.set(module, effects);
  return effects;
}

const results = [];
for (const file of sourceFiles(componentsRoot)) {
  const sf = parse(file);
  const rel = ownPath(file);
  const isHook = rel.includes('/hooks/');
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (st.importClause?.isTypeOnly) continue;
    const named = st.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every(el => el.isTypeOnly)) continue;
    const module = normalizedModule(file, st.moduleSpecifier.text);
    if (!module.startsWith(enginePrefix)) continue;
    const line = location(sf, st);
    const declPos = st.getStart(sf);
    const bindings = valueBindings(st.importClause);
    if (bindings.length === 0) {
      const evalFx = moduleEvaluateEffects(module);
      results.push({
        file: rel, hook: isHook, line, declPos, module: module.slice(srcPrefix.length + 1),
        imported: '*', local: null,
        usage: { calls: [], news: [], callbacks: [], refs: 0, refLines: [], typeRefs: 0, typeRefLines: [] },
        nature: evalFx.length
          ? { kind: 'module-eval', purity: 'effect', effects: evalFx, reads: [] }
          : { kind: 'module-eval', purity: 'pure', effects: [], reads: [] },
        typeOnly: false,
      });
      continue;
    }
    for (const b of bindings) {
      const isNs = b.imported === '*';
      const usage = usageInFile(sf, b.local, isNs);
      let nature;
      if (isNs) {
        const members = new Set();
        for (const c of [...usage.calls, ...usage.news, ...usage.callbacks]) {
          if (typeof c === 'string' && c.includes(':')) members.add(c.split(':')[1].replace(/#\d+$/, ''));
        }
        if (members.size === 0) {
          nature = { kind: 'namespace', purity: 'ns', effects: [], reads: [] };
        } else {
          const effects = [];
          const reads = [];
          const memberFx = new Map();
          let purity = 'pure';
          let kind = 'namespace';
          for (const m of members) {
            const n = symbolNature(module, m);
            memberFx.set(m, n);
            if (n.purity === 'effect') purity = 'effect';
            if (n.kind === 'class') kind = 'class';
            for (const e of n.effects ?? []) effects.push(`ns:${m}: ${e}`);
            for (const x of n.reads ?? []) reads.push(`ns:${m}: ${x}`);
          }
          nature = { kind, purity, effects, reads, memberFx };
        }
      } else {
        nature = symbolNature(module, b.imported);
        if (nature.kind === 'var' && !nature.callable) {
          for (const c of usage.callbacks) { usage.refs += 1; usage.refLines.push(String(c).replace(/:.*$/, '')); }
          usage.callbacks = [];
        }
      }
      results.push({
        file: rel, hook: isHook, line, declPos, module: module.slice(srcPrefix.length + 1),
        imported: b.imported, local: b.local, usage, nature,
        typeOnly: usage.calls.length + usage.news.length + usage.callbacks.length === 0 && usage.refs === 0 && usage.typeRefs > 0,
      });
    }
  }
}

const summary = { total: results.length };
for (const r of results) {
  const invoked = r.usage.calls.length + r.usage.news.length + r.usage.callbacks.length > 0;
  const u = invoked ? 'invoke'
    : (r.usage.refs > 0 ? 'referenced' : (r.typeOnly ? 'type-only' : 'unused'));
  const key = `${u}|${r.hook ? 'hook' : 'non-hook'}|${r.nature.purity}`;
  summary[key] = (summary[key] ?? 0) + 1;
}
summary.fileModuleEdges = new Set(results.map(r => `${r.file}|${r.module}`)).size;
summary.runtimeFileModuleEdges = new Set(results.filter(r => !r.typeOnly).map(r => `${r.file}|${r.module}`)).size;
summary.typeOnlyBindings = results.filter(r => r.typeOnly).length;
summary.ambientReadBindings = results.filter(r => (r.usage.calls.length + r.usage.news.length + r.usage.callbacks.length > 0) && (r.nature.reads?.length ?? 0) > 0).length;
console.log(JSON.stringify(summary, null, 2));

const invokeSites = (r) => [
  ...r.usage.calls.map(c => `call@${c}`),
  ...r.usage.news.map(c => `new@${c}`),
  ...r.usage.callbacks.map(c => `callback@${c}`),
];
const pool = results.filter(r => invokeSites(r).length > 0 && r.nature.purity === 'effect');
console.log('\n=== EFFECT (follow-up pool) ===');
for (const r of pool) {
  console.log(`${r.file}:${r.line} ${r.module}#${r.imported} use@${invokeSites(r).join(',')} :: ${r.nature.effects.join('; ')}`);
}

const readPool = results.filter(r => invokeSites(r).length > 0 && (r.nature.reads?.length ?? 0) > 0);
console.log('\n=== AMBIENT READS (browser-settings/clock; geen effect) ===');
for (const r of readPool) {
  console.log(`${r.file}:${r.line} ${r.module}#${r.imported} use@${invokeSites(r).join(',')} :: ${r.nature.reads.join('; ')}`);
}

const RENDERER_CLASSES = new Set(['GanttRenderer', 'HistogramRenderer', 'MiniMapRenderer']);
const violations = [];
const r1Seen = new Set();
const r1Occ = new Map();
const memberOfSite = (s) => (typeof s === 'string' && s.includes(':') ? s.slice(s.indexOf(':') + 1).replace(/#\d+$/, '') : null);
for (const r of results) {
  const rendererModule = r.module.startsWith('engine/renderer/');
  for (const n of r.usage.news) {
    const member = memberOfSite(n);
    const sym = member && r.nature.memberFx ? r.nature.memberFx.get(member) : null;
    const name = member ?? r.imported;
    const isClass = sym ? sym.kind === 'class' : r.nature.kind === 'class';
    if (rendererModule && isClass && RENDERER_CLASSES.has(name)) {
      violations.push(`R3|${r.file}:${r.line}|${r.module}#${name}|new@${n} :: renderer-constructor buiten ctorAllowlist (geldt vóór de /hooks/-exemptie)`);
    }
  }
  const r1Key = `${r.file}|${r.module}|${r.line}|${r.declPos}`;
  if (!r1Seen.has(r1Key)) {
    r1Seen.add(r1Key);
    const evalFx = moduleEvaluateEffects(`${srcPrefix}/${r.module}`);
    if (evalFx.length > 0) {
      const occKey = `${r.file}|${r.module}|${r.line}`;
      const occ = (r1Occ.get(occKey) ?? 0) + 1;
      r1Occ.set(occKey, occ);
      const site = occ > 1 ? `evaluate#${occ}` : 'evaluate';
      violations.push(`R1|${r.file}:${r.line}|${r.module}#*|${site} :: ${evalFx.join('; ')}`);
    }
  }
  if (r.hook) continue;
  const sites = invokeSites(r);
  if (r.nature.memberFx) {
    for (const s of sites) {
      const member = memberOfSite(s);
      const n = member ? r.nature.memberFx.get(member) : null;
      if (n && n.purity === 'effect') {
        violations.push(`R2|${r.file}:${r.line}|${r.module}#${member}|${s} :: ${n.effects.join('; ')}`);
      } else if (!n && r.nature.purity === 'effect') {
        violations.push(`R2|${r.file}:${r.line}|${r.module}#${r.imported}|${s} :: ${r.nature.effects.join('; ')}`);
      }
    }
  } else if (sites.length > 0 && r.nature.purity === 'effect') {
    for (const s of sites) {
      violations.push(`R2|${r.file}:${r.line}|${r.module}#${r.imported}|${s} :: ${r.nature.effects.join('; ')}`);
    }
  }
  if (r.usage.refs > 0 && r.nature.purity === 'effect') {
    violations.push(`R2-ref|${r.file}:${r.line}|${r.module}#${r.imported}|ref@${r.usage.refLines.join(',')} :: conservatief: effectful callable als waarde gerefereerd, ontsnapt aan directe call-analyse`);
  }
}
console.log(`\n=== VIOLATIONS (gate-input, ${violations.length}) — baseline-sleutels rule|file:line|module#symbol|site, toe te passen NADAT alle rules violations hebben verzameld ===`);
for (const v of violations.slice().sort()) console.log(v);

const MUT_NAME = /^(start|begin|apply|commit|mutate|set|add|remove|delete|insert|update|edit|assign|request|save|clear|reset|undo|redo|toggle|dissolve|link|unlink|move|place|drop|drag|split|merge|seal|open|close|load|store|write|send|emit|publish|notify|schedule|dispatch|cancel|abort)/i;
const seen = new Map();
for (const r of results.filter(r => invokeSites(r).length > 0 && MUT_NAME.test(r.imported))) {
  const k = `${r.module}#${r.imported}`;
  if (!seen.has(k)) seen.set(k, { purity: r.nature.purity, files: new Set() });
  seen.get(k).files.add(`${r.file}:${r.line}`);
}
console.log('\n=== watch-list: mutatie-naam, actueel puur ===');
for (const [k, v] of [...seen.entries()].sort()) console.log(`${k} purity=${v.purity} <- ${[...v.files].join(' ')}`);

if (asMarkdown) {
  const rows = results.map(r => {
    const sites = invokeSites(r);
    const used = sites.length > 0;
    const reads = r.nature.reads ?? [];
    let klasse;
    if (r.typeOnly) klasse = 'type-only';
    else if (used && r.nature.purity === 'effect') klasse = (r.usage.calls.length + r.usage.news.length > 0) ? 'EFFECT' : 'EFFECT-callback';
    else if (used && reads.length > 0) klasse = 'aanroep-read';
    else if (used) klasse = r.usage.news.length > 0 ? 'new-puur' : (r.usage.calls.length === 0 && r.usage.callbacks.length > 0 ? 'callback-puur' : 'aanroep-puur');
    else if (r.nature.purity === 'const') klasse = 'const-ref';
    else klasse = 'ref-fn';
    const use = [...sites,
      ...(r.usage.refs > 0 ? [`ref@${r.usage.refLines.slice(0, 3).join(',')}`] : []),
      ...(r.usage.typeRefs > 0 ? [`type@${r.usage.typeRefLines.slice(0, 3).join(',')}`] : []),
      ...(reads.length > 0 ? [`read: ${reads.join('; ')}`] : [])].join(' ');
    return { file: r.file, line: r.line, mod: `${r.module}#${r.imported}`, klasse, use, hook: r.hook };
  }).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const lines = [];
  let cur = null;
  for (const r of rows) {
    if (r.file !== cur) { cur = r.file; lines.push(`\n### ${r.file}${r.hook ? ' (hook)' : ''}`); }
    lines.push(`- L${r.line} → ${r.mod} — ${r.klasse}${r.use ? `  (${r.use})` : ''}`);
  }
  console.log('\n=== APPENDIX (markdown) ===');
  console.log(lines.join('\n'));
}
