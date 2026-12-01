import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { readIFCWithXerReconstruction } from '@/services/ifc/ifcReadWithXer';
import { readIfcBytes } from '@/services/ifc/foreign/ifcBytesRoute';

const [, , file, flags, output] = process.argv;
const bytes = Uint8Array.from(readFileSync(file));
const content = new TextDecoder().decode(bytes);
const open = flags === 'on' ? () => readIfcBytes(bytes, {}, { createWorker: () => null })
  : () => readIFCWithXerReconstruction(content);
for (let i = 0; i < 3; i++) assert.equal((await open()).tasks.length, 20000);

const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.setSamplingInterval', { interval: 500 });
await session.post('Profiler.start');
const reads = [];
for (let i = 0; i < 8; i++) {
  globalThis.gc();
  const cpu = process.cpuUsage();
  const start = performance.now();
  const result = await open();
  const ms = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  assert.equal(result.tasks.length, 20000);
  assert.equal(result.ifcPlanningRepairs, undefined);
  reads.push({ ms, cpuMs: (user + system) / 1000 });
}
const { profile } = await session.post('Profiler.stop');
session.disconnect();
const nodes = new Map(profile.nodes.map(node => [node.id, node]));
const parents = new Map();
for (const node of profile.nodes) for (const id of node.children ?? []) parents.set(id, node.id);
const stages = new Map();
const self = new Map();
const stageNames = ['readIFC', 'extractTasks', 'extractNesting', 'collectIfcGlobalIds', 'scanStep', 'classify', 'readIfcBytesDetailed'];
for (let i = 0; i < profile.samples.length; i++) {
  const sample = profile.samples[i];
  const us = profile.timeDeltas[i];
  const names = new Set();
  for (let id = sample; id !== undefined; id = parents.get(id)) names.add(nodes.get(id).callFrame.functionName);
  for (const name of stageNames) if (names.has(name)) stages.set(name, (stages.get(name) ?? 0) + us);
  if (names.has('readIFC')) {
    const leaf = nodes.get(sample).callFrame.functionName || '(anoniem)';
    self.set(leaf, (self.get(leaf) ?? 0) + us);
  }
}
assert.ok(stages.get('readIFC') > 0);
writeFileSync(output, JSON.stringify({ reads, stagesUs: Object.fromEntries(stages),
  readerSelfUs: Object.fromEntries([...self].sort((a, b) => b[1] - a[1])) }));
