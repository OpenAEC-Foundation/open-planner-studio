#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  location, parse, pathsFor, repositoryRoot, slash, sourceFiles, ts, valueBindings,
} from './lib/ts-imports.mjs';

const root = repositoryRoot('verify-store-boundaries.mjs', resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const { ownPath, normalizedModule } = pathsFor(root);
const violations = [];

function appStoreModule(file, specifier) {
  return normalizedModule(file, specifier) === slash(resolve(root, 'src/state/appStore'));
}

function compatibilityModule(file, specifier) {
  const normalized = normalizedModule(file, specifier);
  return normalized === slash(resolve(root, 'src/state/batchTransaction'))
    || normalized === slash(resolve(root, 'src/state/mcpTransaction'));
}

function importsOf(sourceFile, predicate) {
  const found = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!predicate(specifier)) continue;
    for (const binding of valueBindings(statement.importClause)) {
      found.push({ ...binding, declaration: statement });
    }
  }
  return found;
}

function isWithin(node, ancestor) {
  for (let current = node.parent; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

function functionName(node) {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name.text;
  if ((ts.isFunctionExpression(node) || ts.isArrowFunction(node))
      && node.parent && ts.isVariableDeclaration(node.parent)
      && ts.isIdentifier(node.parent.name)) return node.parent.name.text;
  return null;
}

function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current)) return current;
  }
  return null;
}

function identifierUses(sourceFile, local) {
  const uses = [];
  function visit(node) {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node) && node.text === local) uses.push(node);
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(sourceFile, visit);
  return uses;
}

function report(file, sourceFile, node, message) {
  violations.push(`${ownPath(file)}:${location(sourceFile, node)} — ${message}`);
}

const strictFiles = [
  ...sourceFiles(resolve(root, 'src/state/runtime')),
  ...sourceFiles(resolve(root, 'src/services/mcp/tools')),
];
for (const file of strictFiles) {
  const sourceFile = parse(file);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(file, specifier))) {
    if (binding.imported === 'useAppStore' || binding.imported === 'appStoreContext'
        || binding.imported === '*' || binding.imported === 'default') {
      report(file, sourceFile, binding.declaration,
        `verboden singletonimport '${binding.imported}' in storegebonden runtimecode`);
    }
  }
  for (const binding of importsOf(sourceFile, (specifier) => compatibilityModule(file, specifier))) {
    report(file, sourceFile, binding.declaration,
      `verboden import uit singletonadapter '${binding.imported}' in storegebonden runtimecode`);
  }
}

const coreFiles = sourceFiles(resolve(root, 'src/core'));
for (const file of coreFiles) {
  const sourceFile = parse(file);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(file, specifier))) {
    report(file, sourceFile, binding.declaration,
      `waarde-import '${binding.imported}' uit appStore in de headless kern (gebruik appStoreFactory)`);
  }
}

const saveWorkerFiles = sourceFiles(resolve(root, 'src/services/ifc/saveWorker'));
for (const file of saveWorkerFiles) {
  const sourceFile = parse(file);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(file, specifier))) {
    report(file, sourceFile, binding.declaration,
      `waarde-import '${binding.imported}' uit appStore in de opslagworker (gebruik appStoreFactory)`);
  }
}

const stateRoot = slash(resolve(root, 'src/state'));
const ifcxCoreFiles = sourceFiles(resolve(root, 'src/services/ifc/ifcx'));
for (const file of ifcxCoreFiles) {
  const sourceFile = parse(file);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier)) continue;
    const target = normalizedModule(file, specifier.text);
    if (target === stateRoot || target.startsWith(`${stateRoot}/`)) {
      report(file, sourceFile, statement,
        `import '${specifier.text}' uit src/state in de IFCX-kern (de laadgrens staat in src/services/documentData.ts)`);
    }
  }
}

function runtimeSpecifiers(sourceFile) {
  const found = [];
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause || valueBindings(clause).length > 0) found.push({ node: statement, text: statement.moduleSpecifier.text });
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        && !statement.isTypeOnly) {
      const clause = statement.exportClause;
      const values = !clause || !ts.isNamedExports(clause) || clause.elements.some(element => !element.isTypeOnly);
      if (values) found.push({ node: statement, text: statement.moduleSpecifier.text });
    }
  }
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0])) {
      found.push({ node, text: node.arguments[0].text });
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(sourceFile, visit);
  return found;
}

function moduleFile(modulePath) {
  for (const candidate of [`${modulePath}.ts`, `${modulePath}.tsx`, `${modulePath}/index.ts`]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const storeModules = ['src/state/appStore', 'src/state/appStoreFactory'].map(path => slash(resolve(root, path)));
const storeFolders = ['src/state/slices', 'src/components', 'src/hooks'].map(path => slash(resolve(root, path)));
const isStoreOrUi = (modulePath) => storeModules.includes(modulePath)
  || storeFolders.some(folder => modulePath === folder || modulePath.startsWith(`${folder}/`));
const ifcxClosureEntries = ['src/services/ifc/ifcx/index.ts', 'src/services/documentData.ts']
  .map(path => resolve(root, path)).filter(file => existsSync(file));
const reached = new Map(ifcxClosureEntries.map(file => [file, null]));
const pending = [...ifcxClosureEntries];
while (pending.length > 0) {
  const file = pending.pop();
  const sourceFile = parse(file);
  for (const { node, text } of runtimeSpecifiers(sourceFile)) {
    const modulePath = normalizedModule(file, text);
    if (modulePath === text) continue;
    if (isStoreOrUi(modulePath)) {
      const chain = [];
      for (let at = file; at; at = reached.get(at)) chain.unshift(ownPath(at));
      report(file, sourceFile, node,
        `de IFCX-kern bereikt '${ownPath(modulePath)}' via ${chain.join(' → ')}`);
      continue;
    }
    const target = moduleFile(modulePath);
    if (target && !reached.has(target)) {
      reached.set(target, file);
      pending.push(target);
    }
  }
}

const headlessMcpFiles = [
  ...sourceFiles(resolve(root, 'headless/mcp-server/src')),
  ...['src/services/mcp/freshness.ts', 'src/services/mcp/requestHandler.ts', 'src/services/mcp/context.ts',
    'src/services/mcp/backupService.ts', 'src/state/blockingDialogs.ts']
    .map((file) => resolve(root, file))
    .filter((file) => existsSync(file)),
];
for (const file of headlessMcpFiles) {
  const sourceFile = parse(file);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(file, specifier))) {
    report(file, sourceFile, binding.declaration,
      `waarde-import '${binding.imported}' uit appStore in code van de headless MCP-server (gebruik appStoreFactory)`);
  }
}

const staleFile = resolve(root, 'src/services/mcp/staleGuard.ts');
if (existsSync(staleFile)) {
  const sourceFile = parse(staleFile);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(staleFile, specifier))) {
    if (binding.imported === 'useAppStore') {
      report(staleFile, sourceFile, binding.declaration, "'useAppStore' is verboden in staleGuard");
      continue;
    }
    if (binding.imported !== 'appStoreContext') continue;
    for (const use of identifierUses(sourceFile, binding.local)) {
      const fn = enclosingFunction(use);
      const parameter = fn?.parameters.find((candidate) => isWithin(use, candidate));
      if (functionName(fn) !== 'ensureFreshSchedule' || !parameter) {
        report(staleFile, sourceFile, use,
          `'${binding.local}' mag alleen de defaultparameter van ensureFreshSchedule binden`);
      }
    }
  }
}

const backupFile = resolve(root, 'src/services/mcp/backup.ts');
if (existsSync(backupFile)) {
  const sourceFile = parse(backupFile);
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(backupFile, specifier))) {
    if (binding.imported === 'useAppStore') {
      report(backupFile, sourceFile, binding.declaration, "'useAppStore' is verboden in backup.ts");
      continue;
    }
    if (binding.imported !== 'appStoreContext') continue;
    for (const use of identifierUses(sourceFile, binding.local)) {
      if (functionName(enclosingFunction(use)) !== 'service') {
        report(backupFile, sourceFile, use,
          `'${binding.local}' mag alleen in de dunne service()-appwrapper worden gebruikt`);
      }
    }
  }
}

const serverFile = resolve(root, 'src/services/mcp/server.ts');
if (existsSync(serverFile)) {
  const sourceFile = parse(serverFile);
  const allowed = {
    useAppStore: new Set(['applyAiModeLive', 'buildLiveController']),
    appStoreContext: new Set(['buildMcpContext']),
  };
  for (const binding of importsOf(sourceFile, (specifier) => appStoreModule(serverFile, specifier))) {
    if (!(binding.imported in allowed)) continue;
    for (const use of identifierUses(sourceFile, binding.local)) {
      const fn = functionName(enclosingFunction(use));
      if (!allowed[binding.imported].has(fn)) {
        report(serverFile, sourceFile, use,
          `'${binding.local}' wordt buiten een toegestane app-compositionfunctie gebruikt`);
      }
    }
  }
}

for (const relativeAdapter of ['src/state/batchTransaction.ts', 'src/state/mcpTransaction.ts']) {
  const file = resolve(root, relativeAdapter);
  if (!existsSync(file)) continue;
  const sourceFile = parse(file);
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (ts.isPropertyAccessExpression(expression)
          && (expression.name.text === 'getState' || expression.name.text === 'setState')) {
        report(file, sourceFile, node, `adapter bevat verboden .${expression.name.text}(`);
      }
      if (ts.isIdentifier(expression) && expression.text === 'createSnapshot') {
        report(file, sourceFile, node, 'adapter bevat verboden createSnapshot(');
      }
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(sourceFile, visit);
}

const slicesDir = resolve(root, 'src/state/slices');
const sliceUnitFiles = [...sourceFiles(slicesDir), resolve(root, 'src/state/gridTransaction.ts')].filter(existsSync);
const sliceKeyOwner = new Map();
const sliceUnitOfFile = new Map();
for (const file of sliceUnitFiles) {
  const sourceFile = parse(file);
  for (const statement of sourceFile.statements) {
    if (!ts.isInterfaceDeclaration(statement) || !/Slice$/.test(statement.name.text)) continue;
    if (!statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const within = relative(slicesDir, file);
    const unit = within.includes(sep) ? dirname(file) : file;
    sliceUnitOfFile.set(file, unit);
    for (const member of statement.members) {
      if (ts.isPropertySignature(member) && member.name && ts.isIdentifier(member.name)
          && !sliceKeyOwner.has(member.name.text)) {
        sliceKeyOwner.set(member.name.text, unit);
      }
    }
  }
}

const assignmentOperators = new Set([
  ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.PercentEqualsToken,
  ts.SyntaxKind.AmpersandEqualsToken, ts.SyntaxKind.BarEqualsToken, ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.LessThanLessThanEqualsToken, ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
]);

function sliceUnitOf(file) {
  const known = sliceUnitOfFile.get(file);
  if (known) return known;
  return relative(slicesDir, file).includes(sep) ? dirname(file) : null;
}

function isStoreRuntimeType(typeNode) {
  return !!typeNode && ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)
    && typeNode.typeName.text === 'StoreRuntime';
}

function isTypeReferenceTo(typeNode, name) {
  return !!typeNode && ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)
    && typeNode.typeName.text === name;
}

function bindingNameIds(name) {
  if (ts.isIdentifier(name)) return [name];
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    const ids = [];
    for (const element of name.elements) {
      if (ts.isBindingElement(element) && ts.isIdentifier(element.name)) ids.push(element.name);
    }
    return ids;
  }
  return [];
}

const sliceSourceFiles = new Map(sliceUnitFiles.map(file => [file, parse(file)]));
function visitDeclIn(sf, predicate) {
  let found = null;
  (function visit(node) {
    if (!found && predicate(node)) found = node;
    ts.forEachChild(node, visit);
  })(sf);
  return found;
}
function resolveInRefFile(name, refFile, kind) {
  const own = refFile ? sliceSourceFiles.get(refFile) : null;
  if (own) {
    const pred = kind === 'function'
      ? (n) => ts.isFunctionDeclaration(n) && n.name?.text === name
      : (n) => (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name?.text === name;
    const local = visitDeclIn(own, pred);
    if (local) return local;
    for (const st of own.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      for (const b of valueBindings(st.importClause)) {
        if (b.local !== name || b.imported === '*') continue;
        const target = moduleFile(normalizedModule(refFile, st.moduleSpecifier.text));
        if (!target) continue;
        const sf = sliceSourceFiles.get(target) ?? parse(target);
        const imported = visitDeclIn(sf, kind === 'function'
          ? (n) => ts.isFunctionDeclaration(n) && n.name?.text === b.imported
          : (n) => (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name?.text === b.imported);
        if (imported) return imported;
      }
    }
  }
  for (const sf of sliceSourceFiles.values()) {
    const found = visitDeclIn(sf, kind === 'function'
      ? (n) => ts.isFunctionDeclaration(n) && n.name?.text === name
      : (n) => (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name?.text === name);
    if (found) return found;
  }
  return null;
}
function findTypeDeclByName(name, refFile) {
  return resolveInRefFile(name, refFile, 'type');
}
function findFunctionDeclByName(name, refFile) {
  return resolveInRefFile(name, refFile, 'function');
}
function interfaceMemberType(hostName, memberName, refFile) {
  const hostDecl = hostName ? findTypeDeclByName(hostName, refFile) : null;
  if (!hostDecl || !ts.isInterfaceDeclaration(hostDecl)) return null;
  const member = hostDecl.members.find(m => ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name) && m.name.text === memberName);
  return member && ts.isPropertySignature(member) ? member.type ?? null : null;
}
function paramTypeOf(fn, localName, refFile) {
  for (const p of fn.parameters ?? []) {
    if (ts.isIdentifier(p.name)) {
      if (p.name.text === localName) return p.type ?? null;
    } else if (ts.isObjectBindingPattern(p.name)) {
      for (const el of p.name.elements) {
        if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name) || el.name.text !== localName) continue;
        const prop = el.propertyName ?? el.name;
        const propName = ts.isIdentifier(prop) ? prop.text : null;
        if (propName) {
          const memberType = interfaceMemberType(typeRefName(p.type), propName, refFile);
          if (memberType) return memberType;
        }
        return p.type ?? null;
      }
    }
  }
  return null;
}
function storeRuntimePropsOfType(typeNode, seen = new Set(), refFile = null) {
  const props = new Set();
  if (!typeNode || seen.has(typeNode)) return props;
  seen.add(typeNode);
  if (ts.isTypeLiteralNode(typeNode)) {
    for (const m of typeNode.members) {
      if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name) && isStoreRuntimeType(m.type)) props.add(m.name.text);
    }
    return props;
  }
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const name = typeNode.typeName.text;
    if ((name === 'ReturnType' || name === 'Partial') && typeNode.typeArguments?.length === 1) {
      return storeRuntimePropsOfType(typeNode.typeArguments[0], seen, refFile);
    }
    const decl = findTypeDeclByName(name, refFile);
    if (!decl) return props;
    if (ts.isInterfaceDeclaration(decl)) {
      for (const m of decl.members) {
        if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name) && isStoreRuntimeType(m.type)) props.add(m.name.text);
      }
      return props;
    }
    return storeRuntimePropsOfType(decl.type, seen, refFile);
  }
  if (ts.isTypeQueryNode(typeNode) && ts.isIdentifier(typeNode.exprName)) {
    const fn = findFunctionDeclByName(typeNode.exprName.text, refFile);
    if (!fn) return props;
    if (fn.type) return storeRuntimePropsOfType(fn.type, seen, refFile);
    let retObj = null;
    (function visit(node) {
      if (retObj) return;
      if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) retObj = node.expression;
      ts.forEachChild(node, visit);
    })(fn.body ?? fn);
    if (!retObj) return props;
    for (const prop of retObj.properties) {
      const name = prop.name && ts.isIdentifier(prop.name) ? prop.name.text : null;
      if (!name) continue;
      const init = prop.initializer ?? null;
      let type = null;
      if (ts.isShorthandPropertyAssignment(prop)) type = paramTypeOf(fn, name, refFile);
      else if (init && ts.isIdentifier(init)) type = paramTypeOf(fn, init.text, refFile);
      else if (init && ts.isPropertyAccessExpression(init) && ts.isIdentifier(init.expression)) {
        type = interfaceMemberType(typeRefName(paramTypeOf(fn, init.expression.text, refFile)), init.name.text, refFile);
      }
      if (isStoreRuntimeType(type)) props.add(name);
    }
  }
  return props;
}
const runtimeHostProps = new Map();
for (const file of sliceUnitFiles) {
  const sourceFile = sliceSourceFiles.get(file);
  function scanHostTypes(node) {
    if (!ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node)) {
      ts.forEachChild(node, scanHostTypes);
      return;
    }
    const name = node.name?.text;
    if (!name) return;
    const props = ts.isInterfaceDeclaration(node)
      ? node.members
        .filter(m => ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name) && isStoreRuntimeType(m.type))
        .map(m => m.name.text)
      : [...storeRuntimePropsOfType(node.type, new Set(), file)];
    if (props.length) {
      if (!runtimeHostProps.has(name)) runtimeHostProps.set(name, new Set());
      for (const p of props) runtimeHostProps.get(name).add(p);
    }
    ts.forEachChild(node, scanHostTypes);
  }
  scanHostTypes(sourceFile);
}
function typeRefName(typeNode) {
  return typeNode && ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)
    ? typeNode.typeName.text : null;
}
function enclosingParamType(id) {
  for (let current = id.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current)) {
      for (const parameter of current.parameters) {
        const match = bindingNameIds(parameter.name).find(nameId => nameId.text === id.text);
        if (match) return parameter.type ?? null;
      }
    }
  }
  return null;
}
const runtimeBoundIds = new Set();
for (const file of sliceUnitFiles) {
  const sourceFile = sliceSourceFiles.get(file);
  function scanRuntimeBindings(node) {
    if (ts.isParameter(node) && isStoreRuntimeType(node.type)) {
      for (const nameId of bindingNameIds(node.name)) runtimeBoundIds.add(nameId);
    }
    if (ts.isParameter(node) && ts.isObjectBindingPattern(node.name)) {
      const host = typeRefName(node.type);
      const props = host ? runtimeHostProps.get(host) : undefined;
      if (props) {
        for (const element of node.name.elements) {
          if (!ts.isBindingElement(element)) continue;
          const prop = element.propertyName ?? element.name;
          if (ts.isIdentifier(prop) && props.has(prop.text) && ts.isIdentifier(element.name)) {
            runtimeBoundIds.add(element.name);
          }
        }
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer
        && ts.isIdentifier(node.initializer)) {
      const host = typeRefName(enclosingParamType(node.initializer));
      const props = host ? runtimeHostProps.get(host) : undefined;
      if (props) {
        for (const element of node.name.elements) {
          if (!ts.isBindingElement(element)) continue;
          const prop = element.propertyName ?? element.name;
          if (ts.isIdentifier(prop) && props.has(prop.text) && ts.isIdentifier(element.name)) {
            runtimeBoundIds.add(element.name);
          }
        }
      }
    }
    if (ts.isPropertySignature(node) && node.name && isStoreRuntimeType(node.type)) {
      for (const nameId of bindingNameIds(node.name)) runtimeBoundIds.add(nameId);
    }
    if (ts.isVariableDeclaration(node) && isStoreRuntimeType(node.type)) {
      for (const nameId of bindingNameIds(node.name)) runtimeBoundIds.add(nameId);
    }
    if (ts.isVariableDeclaration(node) && isTypeReferenceTo(node.type, 'AppSliceFactory') && node.initializer
        && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
        && node.initializer.parameters.length > 0) {
      for (const nameId of bindingNameIds(node.initializer.parameters[0].name)) runtimeBoundIds.add(nameId);
    }
    ts.forEachChild(node, scanRuntimeBindings);
  }
  scanRuntimeBindings(sourceFile);
}

for (const file of sliceUnitFiles) {
  const unit = sliceUnitOf(file);
  if (!unit) continue;
  const sourceFile = sliceSourceFiles.get(file);
  function resolveNameBinding(id) {
    if (!ts.isIdentifier(id)) return null;
    for (let current = id.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current)) {
        for (const parameter of current.parameters) {
          const match = bindingNameIds(parameter.name).find(nameId => nameId.text === id.text);
          if (match) return match;
        }
      }
      if (Array.isArray(current.statements)) {
        for (const statement of current.statements) {
          if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations) {
              const match = bindingNameIds(declaration.name).find(nameId => nameId.text === id.text);
              if (match) return match;
            }
          } else if (ts.isFunctionDeclaration(statement) && statement.name && statement.name.text === id.text) {
            return statement.name;
          }
        }
      }
      if ((ts.isForOfStatement(current) || ts.isForInStatement(current))
          && ts.isVariableDeclarationList(current.initializer)) {
        for (const declaration of current.initializer.declarations) {
          const match = bindingNameIds(declaration.name).find(nameId => nameId.text === id.text);
          if (match) return match;
        }
      }
    }
    return null;
  }
  function resolvesToRuntime(id) {
    const binding = resolveNameBinding(id);
    return !!binding && runtimeBoundIds.has(binding);
  }
  const importBindings = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = normalizedModule(file, statement.moduleSpecifier.text);
    for (const binding of valueBindings(statement.importClause)) importBindings.set(binding.local, { module, imported: binding.imported });
  }
  const calendarTasksModule = slash(resolve(root, 'src/state/calendarTasks'));
  const localFunctionByNameId = new Map();
  function collectLocalFunctions(node) {
    if (ts.isFunctionDeclaration(node) && node.name) localFunctionByNameId.set(node.name, node);
    else if (ts.isVariableDeclaration(node) && node.initializer
        && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      for (const nameId of bindingNameIds(node.name)) localFunctionByNameId.set(nameId, node.initializer);
    }
    ts.forEachChild(node, collectLocalFunctions);
  }
  collectLocalFunctions(sourceFile);
  const draftRootIds = new Set();
  const draftAliases = new Map();
  function registerDraftCallback(argument) {
    let fn = (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) ? argument : null;
    if (!fn && ts.isIdentifier(argument)) {
      const binding = resolveNameBinding(argument);
      const target = binding ? localFunctionByNameId.get(binding) : null;
      if (target) fn = target;
    }
    if (fn && fn.parameters.length > 0) {
      for (const nameId of bindingNameIds(fn.parameters[0].name)) draftRootIds.add(nameId);
    }
  }
  function isDraftRelayingCall(node) {
    if (!ts.isCallExpression(node)) return false;
    const expression = node.expression;
    if (ts.isIdentifier(expression)) {
      if (resolveNameBinding(expression)) return false;
      const imp = importBindings.get(expression.text);
      return !!imp && imp.imported === 'applyCalendarLibraryChange' && imp.module === calendarTasksModule;
    }
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
      if (resolveNameBinding(expression.expression)) return false;
      const imp = importBindings.get(expression.expression.text);
      return !!imp && imp.imported === '*' && imp.module === calendarTasksModule
        && expression.name.text === 'applyCalendarLibraryChange';
    }
    return false;
  }
  function isDraftCall(node) {
    if (!ts.isCallExpression(node)) return false;
    const expression = node.expression;
    if (ts.isIdentifier(expression)) return expression.text === 'set' || expression.text === 'produce';
    return ts.isPropertyAccessExpression(expression) && expression.name.text === 'mutate'
      && ts.isIdentifier(expression.expression) && resolvesToRuntime(expression.expression);
  }
  function collectRoots(node) {
    if (ts.isCallExpression(node) && (isDraftCall(node) || isDraftRelayingCall(node))) {
      let register = true;
      if (isDraftRelayingCall(node) && node.arguments.length > 0) {
        const first = unwrapExpr(node.arguments[0]);
        if (ts.isIdentifier(first)) {
          const binding = resolveNameBinding(first);
          register = !!binding && draftRootIds.has(binding);
        } else {
          register = !!draftFieldKeyOfExpr(first);
        }
      }
      if (register) for (const argument of node.arguments) registerDraftCallback(argument);
      if (ts.isIdentifier(node.expression) && node.expression.text === 'set' && node.arguments.length > 0) {
        const patch = node.arguments[0];
        if (ts.isObjectLiteralExpression(patch)) {
          for (const property of patch.properties) {
            const name = ts.isPropertyAssignment(property)
              && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
              ? property.name.text
              : ts.isShorthandPropertyAssignment(property) ? property.name.text : null;
            if (name && sliceKeyOwner.has(name) && sliceKeyOwner.get(name) !== unit) {
              report(file, sourceFile, property,
                `slicebestand muteert veld '${name}' van ${ownPath(sliceKeyOwner.get(name))} via set({ ... })`);
            }
          }
        }
      }
    }
    ts.forEachChild(node, collectRoots);
  }
  collectRoots(sourceFile);
  function unwrapExpr(expression) {
    let current = expression;
    while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current)
        || ts.isParenthesizedExpression(current) || ts.isTypeAssertionExpression(current)
        || ts.isNonNullExpression(current)) {
      current = current.expression;
    }
    return current;
  }
  const draftPreservingCalls = new Map([['find', false], ['at', false], ['filter', true], ['slice', true]]);
  function draftFieldKeyOfExpr(expression) {
    let base = unwrapExpr(expression);
    const steps = [];
    while (ts.isCallExpression(base) || ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) {
      steps.unshift(base);
      base = unwrapExpr(base.expression);
    }
    if (!ts.isIdentifier(base)) return null;
    const binding = resolveNameBinding(base);
    if (!binding) return null;
    const isRoot = draftRootIds.has(binding);
    const alias = isRoot ? null : draftAliases.get(binding);
    if (!isRoot && !alias) return null;
    let key = null;
    let itemsOnly = isRoot ? false : aliasItemsOnly(alias);
    for (const step of steps) {
      if (ts.isCallExpression(step)) {
        const callee = unwrapExpr(step.expression);
        if (!ts.isPropertyAccessExpression(callee) || !draftPreservingCalls.has(callee.name.text)) return null;
        itemsOnly = draftPreservingCalls.get(callee.name.text);
      } else if (ts.isElementAccessExpression(step)) {
        const arg = unwrapExpr(step.argumentExpression);
        if (ts.isStringLiteral(arg)) { if (isRoot && key === null) key = arg.text; }
        else itemsOnly = false;
      } else if (isRoot && key === null) {
        key = step.name.text;
      }
    }
    if (isRoot) return key ? { key, itemsOnly, keys: new Set([key]) } : null;
    return { key: key ?? [...alias.keys][0], itemsOnly, keys: alias.keys };
  }
  function aliasFullKeys(alias) {
    return [...alias.keys].filter(k => alias.fullKeys.has(k));
  }
  function aliasItemsOnly(alias) {
    return alias.keys.size > 0 && aliasFullKeys(alias).length === 0;
  }
  function registerAlias(nameId, key, itemsOnly) {
    let alias = draftAliases.get(nameId);
    if (!alias) {
      alias = { keys: new Set(), fullKeys: new Set() };
      draftAliases.set(nameId, alias);
    }
    if (!alias.keys.has(key)) {
      alias.keys.add(key);
      if (!itemsOnly) alias.fullKeys.add(key);
      return true;
    }
    if (!itemsOnly && !alias.fullKeys.has(key)) {
      alias.fullKeys.add(key);
      return true;
    }
    return false;
  }
  function collectAliases(node) {
    let changed = false;
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isObjectBindingPattern(node.name)) {
        const initializer = unwrapExpr(node.initializer);
        let perProp = false;
        let resolved = null;
        if (ts.isIdentifier(initializer)) {
          const binding = resolveNameBinding(initializer);
          if (binding && draftRootIds.has(binding)) perProp = true;
          else resolved = draftFieldKeyOfExpr(initializer);
        } else {
          resolved = draftFieldKeyOfExpr(initializer);
        }
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          if (perProp && ts.isBindingElement(element)) {
            const prop = element.propertyName ?? element.name;
            if (ts.isIdentifier(prop)) changed = registerAlias(element.name, prop.text, false) || changed;
          } else if (resolved) {
            const isRest = !!element.dotDotDotToken;
            for (const key of resolved.keys) {
              changed = registerAlias(element.name, key, isRest ? true : resolved.itemsOnly) || changed;
            }
          }
        }
      } else {
        const resolved = draftFieldKeyOfExpr(node.initializer);
        if (resolved) {
          for (const nameId of bindingNameIds(node.name)) {
            for (const key of resolved.keys) changed = registerAlias(nameId, key, resolved.itemsOnly) || changed;
          }
        }
      }
    }
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && ts.isVariableDeclarationList(node.initializer)) {
      const resolved = draftFieldKeyOfExpr(node.expression);
      if (resolved) {
        for (const declaration of node.initializer.declarations) {
          for (const nameId of bindingNameIds(declaration.name)) {
            for (const key of resolved.keys) changed = registerAlias(nameId, key, false) || changed;
          }
        }
      }
    }
    ts.forEachChild(node, collectAliases);
    return changed;
  }
  function propagateDraftBindings() {
    let changed = true;
    while (changed) {
      changed = false;
      function visit(node) {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const calleeBinding = resolveNameBinding(node.expression);
          const fn = calleeBinding ? localFunctionByNameId.get(calleeBinding) : null;
          if (fn) {
            node.arguments.forEach((argument, index) => {
              if (index >= fn.parameters.length) return;
              const unwrapped = unwrapExpr(argument);
              const paramIds = bindingNameIds(fn.parameters[index].name);
              if (ts.isIdentifier(unwrapped)) {
                const argBinding = resolveNameBinding(unwrapped);
                if (argBinding && draftRootIds.has(argBinding)) {
                  for (const nameId of paramIds) {
                    if (!draftRootIds.has(nameId)) { draftRootIds.add(nameId); changed = true; }
                  }
                  return;
                }
              }
              const resolved = draftFieldKeyOfExpr(unwrapped);
              if (resolved) {
                for (const nameId of paramIds) {
                  for (const key of resolved.keys) changed = registerAlias(nameId, key, resolved.itemsOnly) || changed;
                }
              }
            });
          }
        }
        ts.forEachChild(node, visit);
      }
      ts.forEachChild(sourceFile, visit);
      if (collectAliases(sourceFile)) changed = true;
    }
  }
  propagateDraftBindings();
  const arrayMutators = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
  function writeTargetKeys(target, allowBareIdentifier, mutatesValue) {
    let access = target;
    if (ts.isIdentifier(access)) {
      if (!allowBareIdentifier) return null;
      const binding = resolveNameBinding(access);
      const alias = binding ? draftAliases.get(binding) : undefined;
      if (!alias) return null;
      const full = aliasFullKeys(alias);
      return full.length ? new Set(full) : null;
    }
    if (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) return null;
    let depth = 0;
    for (;;) {
      depth++;
      const base = unwrapExpr(access.expression);
      if (ts.isIdentifier(base)) break;
      if (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) {
        access = base;
        continue;
      }
      return null;
    }
    const baseId = unwrapExpr(access.expression);
    if (!ts.isIdentifier(baseId)) return null;
    const binding = resolveNameBinding(baseId);
    if (!binding) return null;
    if (draftRootIds.has(binding)) {
      if (ts.isPropertyAccessExpression(access)) return new Set([access.name.text]);
      if (ts.isElementAccessExpression(access) && ts.isStringLiteral(access.argumentExpression)) {
        return new Set([access.argumentExpression.text]);
      }
      return null;
    }
    const alias = draftAliases.get(binding);
    if (!alias) return null;
    if (depth === 1 && !mutatesValue) {
      const full = aliasFullKeys(alias);
      return full.length ? new Set(full) : null;
    }
    return alias.keys;
  }
  function visitWrites(node) {
    let target = null;
    let allowBareIdentifier = false;
    let mutatesValue = false;
    if (ts.isBinaryExpression(node) && assignmentOperators.has(node.operatorToken.kind)) target = node.left;
    else if (ts.isDeleteExpression(node)) target = node.expression;
    else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
        && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) target = node.operand;
    else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'Object'
        && node.expression.name.text === 'assign' && node.arguments.length > 0) {
      target = node.arguments[0];
      allowBareIdentifier = true;
      mutatesValue = true;
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && arrayMutators.has(node.expression.name.text)) {
      target = node.expression.expression;
      allowBareIdentifier = true;
      mutatesValue = true;
    }
    if (target) {
      const keys = writeTargetKeys(target, allowBareIdentifier, mutatesValue);
      if (keys) {
        for (const key of keys) {
          if (sliceKeyOwner.has(key) && sliceKeyOwner.get(key) !== unit) {
            report(file, sourceFile, node,
              `slicebestand muteert veld '${key}' van ${ownPath(sliceKeyOwner.get(key))}; gedeelde veld-logica hoort in de owning slice of een helper in src/state/`);
            break;
          }
        }
      }
    }
    ts.forEachChild(node, visitWrites);
  }
  visitWrites(sourceFile);
}

if (violations.length === 0) {
  console.log(`OK — store-runtimegrenzen bewaakt in ${strictFiles.length} storegebonden modules, ${coreFiles.length} kernmodules, ${saveWorkerFiles.length} modules van de opslagworker, ${headlessMcpFiles.length} modules van de headless MCP-server, ${reached.size} modules die de IFCX-kern bij het draaien laadt en ${sliceUnitFiles.length} slice-units zonder cross-slice veld-mutaties.`);
  process.exit(0);
}

console.error(`XX ${violations.length} overtreding${violations.length === 1 ? '' : 'en'} van store-runtimegrenzen:`);
for (const violation of violations) console.error(`  - ${violation}`);
process.exit(1);
