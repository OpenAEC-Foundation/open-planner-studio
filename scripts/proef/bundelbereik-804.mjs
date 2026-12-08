import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { TraceMap, decodedMappings } from '@jridgewell/trace-mapping';
import ts from 'typescript';

const hash = text => createHash('sha256').update(text).digest('hex');
const sourceFile = name => name.match(/(?:^|\/)((?:src|scripts)\/.+\.[cm]?[jt]sx?)$/)?.[1];
const relativeModule = /^(?:src\/(?!utils\/devBridge\.ts|i18n\/locales\/)|scripts\/)/;
const identifier = /^[\p{ID_Start}_$][\p{ID_Continue}$]*/u;
const cache = new Map();

export async function connectCoverage(context, page) {
  const cdp = await context.newCDPSession(page);
  const settings = { callCount: false, detailed: true, allowTriggeredUpdates: false };
  const workers = new Map();
  const pending = new Map();
  let next = 0;
  const ask = (sessionId, method, params = {}) => {
    const id = ++next;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, sessionId });
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) })
        .catch(error => { pending.delete(id); reject(error); });
    });
  };
  cdp.on('Target.receivedMessageFromTarget', ({ message }) => {
    const result = JSON.parse(message);
    if (!result.id) return;
    const call = pending.get(result.id);
    if (call) {
      pending.delete(result.id);
      if (result.error) call.reject(new Error(result.error.message));
      else call.resolve(result.result);
    }
  });
  cdp.on('Target.detachedFromTarget', ({ sessionId }) => {
    workers.delete(sessionId);
    for (const [id, call] of pending) {
      if (call.sessionId !== sessionId) continue;
      pending.delete(id);
      call.reject(new Error('Worker detached'));
    }
  });
  cdp.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
    const resume = () => ask(sessionId, 'Runtime.runIfWaitingForDebugger');
    if (targetInfo.type !== 'worker') { void resume().catch(() => undefined); return; }
    const ready = ask(sessionId, 'Profiler.enable').then(() => ask(sessionId, 'Profiler.startPreciseCoverage', settings))
      .finally(resume);
    void ready.catch(() => undefined);
    workers.set(sessionId, ready);
  });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', settings);
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
  await cdp.send('Debugger.enable');
  const take = async () => {
    const main = cdp.send('Profiler.takePreciseCoverage');
    const secondary = [...workers.entries()].map(async ([sessionId, ready]) => {
      try { await ready; return (await ask(sessionId, 'Profiler.takePreciseCoverage')).result; }
      catch { return []; }
    });
    return [...(await main).result, ...(await Promise.all(secondary)).flat()];
  };
  let split;
  let splitting;
  cdp.on('Debugger.paused', () => {
    splitting = take().then(result => { split = result; }).finally(() => cdp.send('Debugger.resume'));
    void splitting.catch(() => undefined);
  });
  return {
    clear: take,
    async split() { await splitting; return split; },
    take,
  };
}

function findOwners(source, path) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const owners = [];
  const keyOf = node => {
    const parent = node.parent;
    return node.name?.getText(file) || (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ||
      ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) ? parent.name?.getText(file) : undefined);
  };
  const visit = (node, parent = '') => {
    const name = ts.isFunctionLike(node) ? keyOf(node) : undefined;
    const label = name ? (parent ? parent + '.' + name : name) : parent;
    if (name) owners.push({ from: node.getStart(file), to: node.getEnd(), label });
    ts.forEachChild(node, child => visit(child, label));
  };
  visit(file);
  return (line, col) => {
    const offset = file.getPositionOfLineAndCharacter(line, col);
    for (let at = owners.length - 1; at >= 0; at--) {
      const owner = owners[at];
      if (owner.from <= offset && offset < owner.to) return owner.label;
    }
    return '<module>';
  };
}

async function loadAsset(directory, url, only) {
  const path = new URL(url).pathname.replace(/^\//, '');
  const key = directory + '/' + path + ':' + (only ? [...only].sort().join(',') : '');
  if (cache.has(key)) return cache.get(key);
  const mapPath = join(directory, path + '.map');
  let map;
  try { map = JSON.parse(await readFile(mapPath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' || !path.startsWith('assets/')) throw error;
    return undefined;
  }
  const source = map.sources.map((name, i) => {
    const path = sourceFile(name);
    if (!path || !relativeModule.test(path) || only && !only.has(path)) return undefined;
    const text = map.sourcesContent[i];
    if (typeof text !== 'string') return undefined;
    return { path, lines: text.split('\n'), owner: findOwners(text, path) };
  });
  if (!source.some(Boolean)) return undefined;
  const code = await readFile(join(directory, path), 'utf8');
  const lines = code.split('\n');
  const chunks = [];
  let lineOffset = 0;
  for (const [line, segments] of decodedMappings(new TraceMap(map)).entries()) {
    const text = lines[line] ?? '';
    for (const [index, segment] of segments.entries()) {
      const [col, si, origLine, origCol, ni] = segment;
      const from = lineOffset + col;
      const to = lineOffset + (segments[index + 1]?.[0] ?? text.length);
      if (to <= from || !source[si]) continue;
      const ref = source[si];
      const original = ref.lines[origLine] ?? '';
      const generated = code.slice(from, to);
      const name = map.names[ni];
      const value = typeof name === 'string' && identifier.test(name) ? generated.replace(identifier, name) : generated;
      if (!value) continue;
      chunks.push({ from, to, path: ref.path, line: origLine + 1, original: original.trim(),
        value, owner: ref.owner(origLine, origCol) });
    }
    lineOffset += text.length + 1;
  }
  const asset = { chunks, path: basename(path) };
  cache.set(key, asset);
  return asset;
}

function activeRanges(functions) {
  const ranges = functions.flatMap(({ ranges }) => ranges).filter(({ startOffset, endOffset }) => endOffset > startOffset);
  const events = ranges.flatMap((range, id) => [[range.startOffset, 1, id], [range.endOffset, 0, id]]);
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1] || ranges[b[2]].endOffset - ranges[a[2]].endOffset);
  const open = new Set();
  const active = [];
  let start;
  for (const [at, type, id] of events) {
    const state = prev => prev !== undefined && ranges[prev].count > 0;
    const old = state([...open].at(-1));
    if (type) open.add(id);
    else open.delete(id);
    const live = state([...open].at(-1));
    if (old && !live && at > start) active.push([start, at]);
    if (!old && live) start = at;
  }
  return active;
}

const shortGlobals = new Set(['NaN', 'Map', 'Set', 'URL', 'CSS', 'Intl', 'JSON', 'Math', 'Date']);
const chunkName = /^((?:['"])\.\/?[^'"]*)-[\w-]{8}\.js(['"])$/;

function stableTokens(fragments) {
  let code = '';
  let end = -1;
  for (const fragment of fragments) {
    if (fragment.from !== end) code += '\n';
    code += fragment.value;
    end = fragment.to;
  }
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
  const tokens = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const raw = scanner.getTokenText();
    tokens.push({ kind, raw: kind === ts.SyntaxKind.StringLiteral ? raw.replace(chunkName, '$1.js$2') : raw });
  }
  const bindings = new Map();
  return tokens.map(({ kind, raw }, i) => {
    if (kind !== ts.SyntaxKind.Identifier || raw.length > 3 || shortGlobals.has(raw) ||
      tokens[i-1]?.raw === '.' || tokens[i-1]?.raw === '?.' || tokens[i+1]?.raw === ':') return raw;
    if (tokens[i+1]?.raw === '=>') return '$param';
    if (!bindings.has(raw)) bindings.set(raw, '$id' + bindings.size);
    return bindings.get(raw);
  }).join(' ');
}

export async function describeCoverage(directory, coverage, only) {
  const paths = new Map();
  for (const entry of coverage) {
    if (!entry.url || !/^https?:/.test(entry.url)) continue;
    const parsed = new URL(entry.url);
    if (!parsed.pathname.startsWith('/assets/') || !parsed.pathname.endsWith('.js')) continue;
    const asset = await loadAsset(directory, entry.url, only);
    if (!asset) continue;
    const active = activeRanges(entry.functions);
    let at = 0;
    for (const part of asset.chunks) {
      while (at < active.length && active[at][1] <= part.from) at++;
      if (at === active.length) break;
      if (active[at][0] >= part.to || !part.original) continue;
      const name = part.path + '#' + part.owner;
      const group = paths.get(name) ?? new Map();
      const instance = group.get(asset.path) ?? new Map();
      instance.set(part.from, part);
      group.set(asset.path, instance);
      paths.set(name, group);
    }
  }
  return Object.fromEntries([...paths].sort(([a],[b]) => a.localeCompare(b)).map(([name, group]) => {
    const variants = new Set();
    const rows = [];
    for (const instance of group.values()) {
      const fragments = [...instance.values()].sort((a,b) => a.from-b.from);
      variants.add(hash(stableTokens(fragments)));
      const byLine = new Map();
      for (const { line, original, value } of fragments) {
        const row = byLine.get(line) ?? { line, original, code: '' };
        row.code += value;
        byLine.set(line, row);
      }
      rows.push(...byLine.values());
    }
    return [name, { sha256: hash([...variants].sort().join('\n')), rows }];
  }));
}
