#!/usr/bin/env node
/*
 * Eenmalige analyse voor docs/onderhoudbaarheid/1326/components-engine-edges.md (issue #1326, item 15).
 * Classificeert alle value-edges src/components -> src/engine per binding:
 *   bestand:regel -> engine-module#symbol, en of het een read is (const / pure aanroep / ref)
 *   of een aanroep met side effects (timer, state/service-call, write-outer, arg-mutatie).
 * Purity is transitief: een engine-functie is 'effect' als haar eigen body (direct) hard effects
 * heeft; arg-mutaties van aangeroepen helpers worden niet doorgepropageerd (die muteren clones).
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
const BENIGN_GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Map', 'Set', 'WeakMap', 'Promise', 'RegExp', 'Error', 'Intl', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat', 'isNaN', 'structuredClone', 'URL', 'URLSearchParams', 'getComputedStyle', 'btoa', 'atob', 'performance', 'crypto', 'matchMedia', 'escape', 'unescape', 'queueMicrotask']);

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

function analyzeFnLike(entry, fnNode) {
  const key = `${entry.file}#${fnNode.getStart(entry.sf)}`;
  if (purityCache.has(key)) return purityCache.get(key);
  if (inProgress.has(key)) return { purity: 'pure', effects: [], benign: ['recursion'] };
  inProgress.add(key);
  const locals = collectLocals(fnNode);
  locals.add('this');
  const paramNames = new Set();
  for (const p of fnNode.parameters ?? []) {
    const walkPattern = (n) => {
      if (ts.isIdentifier(n)) paramNames.add(n.text);
      else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach(el => ts.isBindingElement(el) && walkPattern(el.name));
    };
    walkPattern(p.name);
  }
  const imports = moduleImportsOf(entry);
  const effects = [];
  const benign = [];
  function classifyCallee(callee, node) {
    const rootName = rootIdentifier(callee);
    if (!rootName) return;
    if (rootName?.startsWith('#')) return;
    if (locals.has(rootName)) {
      const init = locallyCreatedInitializer(fnNode, rootName);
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
          if (r) { const a = analyzeResolved(r); effects.push(...a.effects.filter(e => !ARG_KINDS.has(e.split(':')[0])).map(e => `via ${callee.name.text}: ${e}`)); }
        }
        return;
      }
      const r = resolveExport(imp.module, imp.imported);
      if (r) {
        const a = analyzeResolved(r);
        effects.push(...a.effects.filter(e => !ARG_KINDS.has(e.split(':')[0])).map(e => `via ${imp.imported}: ${e}`));
        return;
      }
      effects.push(`call-unresolved:${imp.module.slice(srcPrefix.length + 1)}#${imp.imported}`);
      return;
    }
    const local = resolveLocal(entry, rootName);
    if (local && local.kind !== 'namespace') {
      const a = analyzeResolved(local);
      effects.push(...a.effects.filter(e => !ARG_KINDS.has(e.split(':')[0])).map(e => `via-local ${rootName}: ${e}`));
      return;
    }
    if (!ts.isPropertyAccessExpression(callee)) {
      if (!BENIGN_GLOBALS.has(rootName)) effects.push(`call-global-unknown:${rootName}`);
    }
  }
  function visit(node) {
    if (ts.isBinaryExpression(node) && ASSIGN_TOKENS.has(node.operatorToken.kind)) {
      const lhs = node.left;
      const rootName = rootIdentifier(lhs);
      if (rootName && !locals.has(rootName)) {
        const imp = imports.get(rootName);
        const local = imp ? null : resolveLocal(entry, rootName);
        if (local?.kind === 'var' && local.init && (ts.isNewExpression(local.init) || ts.isObjectLiteralExpression(local.init))) {
          if (ts.isNewExpression(local.init) && ['Map', 'Set', 'WeakMap'].includes(local.init.expression.getText(entry.sf))) benign.push(`cache:${rootName}`);
          else benign.push(`module-state:${rootName}`);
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
    }
    ts.forEachChild(node, visit);
  }
  if (fnNode.body) ts.forEachChild(fnNode.body, visit);
  inProgress.delete(key);
  const result = effects.length
    ? { purity: 'effect', effects: [...new Set(effects)], benign: [...new Set(benign)] }
    : { purity: 'pure', effects: [], benign: [...new Set(benign)] };
  purityCache.set(key, result);
  return result;
}

function analyzeResolved(res) {
  if (res.kind === 'function') return analyzeFnLike(res.entry, res.node);
  if (res.kind === 'var') {
    const init = res.init;
    if (!init) return { purity: 'unknown', effects: ['let-no-init'] };
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return analyzeFnLike(res.entry, init);
    return { purity: 'const', effects: [] };
  }
  if (res.kind === 'class') {
    let effects = [];
    for (const member of res.node.members) {
      if (ts.isConstructorDeclaration(member) && member.body) {
        const a = analyzeFnLike(res.entry, member);
        effects.push(...a.effects);
      }
    }
    return effects.length ? { purity: 'effect', effects } : { purity: 'pure', effects: [] };
  }
  return { purity: 'unknown', effects: ['unresolved-kind'] };
}

function symbolNature(module, name) {
  const res = resolveExport(module, name);
  if (!res) return { kind: 'unresolved', purity: 'unknown', effects: ['unresolved-export'] };
  const a = analyzeResolved(res);
  return { kind: res.kind, purity: a.purity, effects: a.effects ?? [], benign: a.benign ?? [] };
}

function usageInFile(sf, local, isNamespace) {
  const calls = [];
  const news = [];
  let refs = 0;
  const refLines = [];
  function visit(node, parent) {
    if (ts.isIdentifier(node) && node.text === local) {
      const isImport = parent && (ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent) || ts.isImportClause(parent));
      const isPropName = parent && ts.isPropertyAccessExpression(parent) && parent.name === node;
      const isDecl = parent && ((ts.isVariableDeclaration(parent) && parent.name === node)
        || (ts.isParameter(parent) && parent.name === node)
        || ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name === node)
        || (ts.isBindingElement(parent) && parent.name === node));
      if (isImport || isPropName || isDecl) return;
      if (parent && ts.isCallExpression(parent) && parent.expression === node) {
        calls.push(location(sf, parent));
        return;
      }
      if (parent && ts.isNewExpression(parent) && parent.expression === node) {
        news.push(location(sf, parent));
        return;
      }
      if (isNamespace && parent && ts.isPropertyAccessExpression(parent) && parent.expression === node) {
        const gp = parent.parent;
        if (gp && ts.isCallExpression(gp) && gp.expression === parent) {
          calls.push(`${location(sf, gp)}:${parent.name.text}`);
          return;
        }
        if (gp && ts.isNewExpression(gp) && gp.expression === parent) {
          news.push(`${location(sf, gp)}:${parent.name.text}`);
          return;
        }
      }
      refs += 1;
      refLines.push(location(sf, node));
      return;
    }
    ts.forEachChild(node, c => visit(c, node));
  }
  ts.forEachChild(sf, n => visit(n, null));
  return { calls, news, refs, refLines };
}

const results = [];
for (const file of sourceFiles(componentsRoot)) {
  const sf = parse(file);
  const rel = ownPath(file);
  const isHook = rel.includes('/hooks/');
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const module = normalizedModule(file, st.moduleSpecifier.text);
    if (!module.startsWith(enginePrefix)) continue;
    const line = location(sf, st);
    for (const b of valueBindings(st.importClause)) {
      const isNs = b.imported === '*';
      const usage = usageInFile(sf, b.local, isNs);
      let nature;
      if (isNs) nature = { kind: 'namespace', purity: 'ns', effects: [] };
      else {
        const single = usage.calls.length === 1 && typeof usage.calls[0] === 'string' && usage.calls[0].includes(':')
          ? usage.calls[0].split(':')[1] : null;
        nature = symbolNature(module, single ?? b.imported);
      }
      results.push({
        file: rel, hook: isHook, line, module: module.slice(srcPrefix.length + 1),
        imported: b.imported, local: b.local, usage, nature,
      });
    }
  }
}

const summary = { total: results.length };
for (const r of results) {
  const u = r.usage.calls.length + r.usage.news.length > 0 ? 'called/new' : (r.usage.refs > 0 ? 'referenced' : 'unused');
  const key = `${u}|${r.hook ? 'hook' : 'non-hook'}|${r.nature.purity}`;
  summary[key] = (summary[key] ?? 0) + 1;
}
console.log(JSON.stringify(summary, null, 2));

const pool = results.filter(r => (r.usage.calls.length + r.usage.news.length > 0) && r.nature.purity === 'effect');
console.log('\n=== EFFECT (follow-up pool) ===');
for (const r of pool) {
  console.log(`${r.file}:${r.line} ${r.module}#${r.imported} use@${[...r.usage.calls, ...r.usage.news].join(',')} :: ${r.nature.effects.join('; ')}`);
}

const MUT_NAME = /^(start|begin|apply|commit|mutate|set|add|remove|delete|insert|update|edit|assign|request|save|clear|reset|undo|redo|toggle|dissolve|link|unlink|move|place|drop|drag|split|merge|seal|open|close|load|store|write|send|emit|publish|notify|schedule|dispatch|cancel|abort)/i;
const seen = new Map();
for (const r of results.filter(r => (r.usage.calls.length + r.usage.news.length > 0) && MUT_NAME.test(r.imported))) {
  const k = `${r.module}#${r.imported}`;
  if (!seen.has(k)) seen.set(k, { purity: r.nature.purity, files: new Set() });
  seen.get(k).files.add(`${r.file}:${r.line}`);
}
console.log('\n=== watch-list: mutatie-naam, actualmente puur ===');
for (const [k, v] of [...seen.entries()].sort()) console.log(`${k} purity=${v.purity} <- ${[...v.files].join(' ')}`);

if (asMarkdown) {
  const rows = results.map(r => {
    const used = r.usage.calls.length + r.usage.news.length > 0;
    let klasse;
    if (used && r.nature.purity === 'effect') klasse = 'EFFECT';
    else if (used) klasse = r.usage.news.length > 0 ? 'new-puur' : 'aanroep-puur';
    else if (r.nature.purity === 'const') klasse = 'const-ref';
    else klasse = 'ref-fn';
    const use = [...r.usage.calls.map(c => `call@${c}`), ...r.usage.news.map(c => `new@${c}`),
      ...(r.usage.refs > 0 ? [`ref@${r.usage.refLines.slice(0, 3).join(',')}`] : [])].join(' ');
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
