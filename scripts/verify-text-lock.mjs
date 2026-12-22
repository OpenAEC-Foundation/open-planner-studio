#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const AGENTS_MAX_LINES = 40;
const CLAUDE_MD = '@AGENTS.md';
const TEXT_PLACES = ['public/docs/', 'public/skills/', 'docs/wiki/', 'docs/release-notes/', '.claude/skills/'];

const base = process.argv[2];
const problems = [];
const agentsLines = readFileSync('AGENTS.md', 'utf8').trimEnd().split('\n').length;
if (agentsLines > AGENTS_MAX_LINES) problems.push(`AGENTS.md heeft ${agentsLines} regels, hoogstens ${AGENTS_MAX_LINES}`);
if (readFileSync('CLAUDE.md', 'utf8').trim() !== CLAUDE_MD) problems.push('CLAUDE.md is meer dan de verwijzing @AGENTS.md');
const added = execFileSync('git', ['diff', '-z', '--no-renames', '--name-only', '--diff-filter=A', base, 'HEAD'], { encoding: 'utf8' }).split('\0');
for (const path of added) {
  if (path.endsWith('.md') && !TEXT_PLACES.some(place => path.startsWith(place))) problems.push(`${path} is een nieuw document`);
}

if (problems.length === 0) {
  console.log('OK  tekstslot');
} else {
  for (const problem of problems) console.log(`XX  tekstslot: ${problem}.`);
  console.log('    Maak AGENTS.md korter, of zeg het in code, een type of een test in plaats van in een nieuw document.');
  process.exitCode = 1;
}
