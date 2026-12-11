#!/usr/bin/env node
import { execFileSync } from 'node:child_process';

const APPROVAL_LABEL = 'tekst-akkoord';
const AGENT_TEXT = [/^AGENTS\.md$/, /^CLAUDE\.md$/, /^\.claude\//];
const USER_TEXT_PLACES = ['public/docs/', 'public/skills/', 'docs/wiki/', 'docs/release-notes/'];
const SHOWN = 5;
const VERB = { A: 'nieuw', D: 'weg', R: 'verplaatst', C: 'gekopieerd' };

function lockedChanges(nameStatus) {
  const changed = [];
  for (const line of nameStatus.split('\n').filter(Boolean)) {
    const [status, ...paths] = line.split('\t');
    for (const path of paths) {
      if (AGENT_TEXT.some(pattern => pattern.test(path))) changed.push(`${path} ${VERB[status[0]] ?? 'gewijzigd'}`);
    }
    const added = status === 'A' || status.startsWith('R') || status.startsWith('C') ? paths.at(-1) : null;
    if (added?.endsWith('.md') && !USER_TEXT_PLACES.some(place => added.startsWith(place))) changed.push(`${added} nieuw`);
  }
  return [...new Set(changed)];
}

const [base, ...labels] = process.argv.slice(2);
const changes = lockedChanges(execFileSync('git', ['diff', '--name-status', '-M', base, 'HEAD'], { encoding: 'utf8' }));
if (changes.length === 0 || labels.includes(APPROVAL_LABEL)) {
  console.log(`OK  tekstslot: ${changes.length === 0 ? 'geen agenttekst gewijzigd of toegevoegd' : `label ${APPROVAL_LABEL}`}`);
} else {
  const more = changes.length > SHOWN ? ` en ${changes.length - SHOWN} meer` : '';
  console.log(`XX  tekstslot: ${changes.slice(0, SHOWN).join(', ')}${more}.`);
  console.log(`    Dat mag alleen met het label ${APPROVAL_LABEL} van de eigenaar; daarna deze job opnieuw draaien.`);
  process.exitCode = 1;
}
