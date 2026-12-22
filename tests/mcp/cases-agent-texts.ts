import { test, assert, assertEq, run } from './harness';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allCommands } from '@/commands/registry';
import { COMMAND_TOOLS } from '@/services/mcp/commandTools';
import { MCP_INSTRUCTIONS } from '@/services/mcp/dispatcher';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const RESPONSE_FIELDS = new Set([
  'scheduleRecalculated',
  'datesAsRecorded',
  'scheduleStale',
  'becameLiteral',
  'summary',
  'sourceMissing',
]);

type Schema = { type?: unknown; properties?: Record<string, Schema>; items?: Schema; enum?: unknown[] };

function agentFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.md')) out.push(p);
    }
  };
  walk(join(ROOT, 'public', 'agent'));
  walk(join(ROOT, 'public', 'skills'));
  return out;
}

function propertyNodes(schema: Schema | undefined, out: Schema[] = []): Schema[] {
  if (!schema || typeof schema !== 'object') return out;
  if (schema.properties) {
    out.push(schema);
    for (const child of Object.values(schema.properties)) propertyNodes(child, out);
  }
  if (schema.items) propertyNodes(schema.items, out);
  return out;
}

function resolvePath(schema: Schema, segs: string[]): Schema | undefined {
  for (const node of propertyNodes(schema)) {
    let cur: Schema | undefined = node;
    for (const seg of segs) {
      while (cur && !cur.properties && cur.items) cur = cur.items;
      cur = cur?.properties?.[seg];
    }
    if (cur) return cur;
  }
  return undefined;
}

interface Registry {
  tools: Set<string>;
  commands: Map<string, Schema>;
  params: Map<string, { enums: unknown[][]; free: boolean }>;
}

function realRegistry(): Registry {
  const tools = new Set(COMMAND_TOOLS.map((t) => t.name));
  const commands = new Map(allCommands().map((c): [string, Schema] => [c.id, c.params as Schema]));
  const params = new Map<string, { enums: unknown[][]; free: boolean }>();
  for (const schema of commands.values()) {
    for (const node of propertyNodes(schema)) {
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        const entry = params.get(key) ?? { enums: [], free: false };
        if (Array.isArray(child.enum)) entry.enums.push(child.enum);
        else entry.free = true;
        params.set(key, entry);
      }
    }
  }
  return { tools, commands, params };
}

const TOOL_NAME = /\bplanner_[a-z_]*[a-z]\b/g;
const COMMAND_ID = /(?<![\w.])[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*(?![\w.])/g;
const COMMAND_PARAM = /`?(?<![\w.])([a-z][a-zA-Z]*\.[a-z][a-zA-Z]*)(?![\w.])`?\s+(?:with\s+)?`([A-Za-z_][\w.]*)/g;

function checkToolNames(label: string, text: string, reg: Registry): string[] {
  return [...text.matchAll(TOOL_NAME)]
    .filter((m) => !reg.tools.has(m[0]))
    .map((m) => `${label}: tool ${m[0]} bestaat niet; er zijn alleen ${[...reg.tools].join(' en ')}`);
}

function checkAgentText(label: string, text: string, reg: Registry): string[] {
  const diffs = checkToolNames(label, text, reg);
  for (const m of text.matchAll(COMMAND_PARAM)) {
    const schema = reg.commands.get(m[1]);
    if (!schema) continue;
    if (!resolvePath(schema, m[2].split('.'))) diffs.push(`${label}: ${m[1]} heeft geen parameter ${m[2]}`);
  }
  for (const span of text.matchAll(/`([^`]+)`/g)) {
    const body = span[1];
    if (/^\w+:\/\//.test(body)) continue;
    if (!/^\s*\{?\s*"?[A-Za-z_]\w*"?\s*:/.test(body)) continue;
    for (const pair of body.matchAll(/"?([A-Za-z_]\w*)"?\s*:\s*("([^"]*)"|[^,}\s]+)/g)) {
      const key = pair[1];
      const value = pair[3];
      if (RESPONSE_FIELDS.has(key)) continue;
      const param = reg.params.get(key);
      if (!param) { diffs.push(`${label}: \`${key}\` is geen parameter van een opdracht (en geen bekend antwoordveld)`); continue; }
      if (value !== undefined && !param.free && !param.enums.some((e) => e.includes(value))) {
        diffs.push(`${label}: \`${key}: "${value}"\` — "${value}" staat in geen enum van ${key}`);
      }
    }
  }
  return diffs;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules') continue;
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

test('wat de AI van het programma leest noemt alleen de twee tools', () => {
  const reg = realRegistry();
  const texts: [string, string][] = [
    ['MCP_INSTRUCTIONS', MCP_INSTRUCTIONS],
    ...COMMAND_TOOLS.map((t): [string, string] => [t.name, JSON.stringify(t)]),
    ...allCommands().map((c): [string, string] => [c.id, `${c.description}\n${JSON.stringify(c.params)}`]),
  ];
  const diffs = texts.flatMap(([label, text]) => checkToolNames(label, text, reg));
  assertEq(diffs, [], 'beschrijvingen en instructies noemen een tool die niet bestaat');
});

test('geen melding in de code noemt nog een oude planner_-tool', () => {
  const reg = realRegistry();
  const dirs = ['src', 'integrations/claude-desktop/src', 'headless/mcp-server/src'].map((d) => join(ROOT, d));
  const stale = dirs.flatMap((d) => sourceFiles(d)).flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(TOOL_NAME)]
      .filter((m) => !reg.tools.has(m[0]))
      .map((m) => `${relative(ROOT, f)}: ${m[0]}`));
  assertEq(stale, [], 'meldingen die de AI ziet noemen een tool die niet meer bestaat');
});

test('elke tool- en parameternaam in de agentteksten bestaat', () => {
  const reg = realRegistry();
  const files = agentFiles();
  assert(files.length >= 3, `verwachtte de agentgids en twee skills, vond ${files.length} bestanden`);
  const diffs = files.flatMap((f) => checkAgentText(relative(ROOT, f), readFileSync(f, 'utf8'), reg));
  assertEq(diffs, [], 'agentteksten wijken af van de tools');
});

test('de poort ziet echt iets: de teksten noemen opdrachten en parameters', () => {
  const text = agentFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
  const reg = realRegistry();
  const commands = new Set([...text.matchAll(COMMAND_ID)].map((m) => m[0]).filter((id) => reg.commands.has(id)));
  const adjacent = [...text.matchAll(COMMAND_PARAM)].filter((m) => reg.commands.has(m[1])).length;
  const pairs = [...text.matchAll(/`\s*\{?\s*"?[A-Za-z_]\w*"?\s*:[^`]*`/g)].length;
  assert(commands.size >= 1, `geen opdrachten gevonden (${commands.size}) — scant de poort nog wel?`);
  assert(adjacent >= 1, `geen "opdracht + parameter"-plekken gevonden (${adjacent})`);
  assert(pairs >= 1, `geen "sleutel: waarde"-spans gevonden (${pairs})`);
});

test('mutatie: een verzonnen tool, parameter, pad of enumwaarde ⇒ rood', () => {
  const reg = realRegistry();
  const cases: [string, RegExp][] = [
    ['Call `planner_run_cpm` first.', /planner_run_cpm bestaat niet/],
    ['Call `planner_get_task` first.', /planner_get_task bestaat niet/],
    ['Set `project.update` `statusDay` first.', /geen parameter statusDay/],
    ['Set project.update `statusDay` first.', /geen parameter statusDay/],
    ['Use task.list with `orphan` filter.', /geen parameter orphan/],
    ['Attach with `task.update` `fields.calendar`.', /geen parameter fields\.calendar/],
    ['Use `task.list` with `orphans: true`.', /geen parameter orphans/],
    ['Set `durationType: "CALENDARDAYS"`.', /staat in geen enum van durationType/],
    ['Pass `{ "type": "XYZ", "date": "2027-01-01" }`.', /staat in geen enum van type/],
  ];
  for (const [text, expect] of cases) {
    const diffs = checkAgentText('mutatie', text, reg);
    assert(diffs.some((d) => expect.test(d)), `niet gemeld: ${text} → ${JSON.stringify(diffs)}`);
  }
  assertEq(checkAgentText('ok', 'With `planner_command_run` use `task.update` `fields.calendarId` and `durationType: "ELAPSEDTIME"`.', reg), [],
    'een correcte zin mag niet rood zijn');
});

await run();
