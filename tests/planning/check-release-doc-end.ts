import { readFileSync } from 'node:fs';
import { checkVoltooid } from './checkKit';
import { REPAIR_SKILL, staleReleaseDocLine } from '../../scripts/lib/release-docs-check';

const release = '.claude/skills/release/referentie.md';
const repair = readFileSync(REPAIR_SKILL, 'utf8');
function rewrapParagraph(lines: string[], prefix: string, before: string, after: string): string[] {
  for (let start = 0; start < lines.length;) {
    if (!lines[start].trim()) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < lines.length && lines[end].trim()) end++;
    const paragraph = lines.slice(start, end).join(' ');
    if (paragraph.startsWith(prefix)) {
      const boundary = before + ' ' + after;
      if (!paragraph.includes(boundary)) throw new Error('Bestaande tekst voor de regelomslagtest ontbreekt');
      const wrapped = paragraph.replace(boundary, before + '\n' + after).split('\n');
      return [...lines.slice(0, start), ...wrapped, ...lines.slice(end)];
    }
    start = end;
  }
  throw new Error('Bestaande reparatieparagraaf ontbreekt');
}

const timingPrefix = '**Tijd.**';
const blockagePrefix = 'Kom je er niet uit';
const timingEnd = 'door tot uiterlijk';
const repairLines = rewrapParagraph(
  rewrapParagraph(repair.split(/\r?\n/), timingPrefix, 'Lukt dat niet, ga dan', timingEnd),
  blockagePrefix, 'stand bij het', 'stoppen om 14:00',
);
function withReleaseSubject(before: string, subject: string): [string, string, number] {
  const index = repairLines.indexOf(before);
  if (index < 0 || !repairLines[index + 1]?.includes('14:00')) {
    throw new Error('Bestaande reparatietekst voor de release-eindtijdtest ontbreekt');
  }
  const lines = [...repairLines];
  lines[index] = subject;
  return [REPAIR_SKILL, lines.join('\n'), index + 2];
}

const stopHeading = repairLines.indexOf('## Stoppen om 14:00');
const nextHeading = repairLines.indexOf('## Blokkade melden', stopHeading + 1);
if (stopHeading < 0 || nextHeading < 0) throw new Error('Bestaande reparatiestop ontbreekt');
function withStopSectionClaim(index: number): [string, string, number] {
  const lines = [...repairLines];
  lines.splice(index, 0, 'De maandagrelease stopt dan, ook als het werk nog loopt.');
  return [REPAIR_SKILL, lines.join('\n'), stopHeading + 1];
}

function withRepairPassageClaim(startText: string, placement: 'before' | 'after' | 'beforeFence', eol = '\n'): [string, string, number] {
  const start = repairLines.findIndex(line => line.startsWith(startText));
  if (start < 0) throw new Error('Bestaande reparatiepassage ontbreekt');
  const end = repairLines.findIndex((line, i) => i > start && (placement === 'beforeFence' ? line === '```' : !line.trim()));
  const trigger = repairLines.findIndex((line, i) => i >= start && line.includes('14:00'));
  if (end < 0 || trigger < start || trigger >= end) throw new Error('Reparatiepassage mist eindgrens of stoptijd');
  const lines = [...repairLines];
  const before = placement === 'before';
  const indent = startText.startsWith('- ') ? '  ' : '';
  lines.splice(before ? start : end, 0, indent + 'De maandagrelease stopt dan ook, ook als het werk nog loopt.');
  return [REPAIR_SKILL, lines.join(eol), trigger + (before ? 2 : 1)];
}

const wrappedTiming = rewrapParagraph(repairLines, timingPrefix, 'Lukt dat niet,', 'ga dan ' + timingEnd).join('\n');
const wrappedBlockage = rewrapParagraph(repairLines, blockagePrefix, 'stand', 'bij het stoppen om 14:00').join('\n');
const wrappedTimingWithClaim = wrappedTiming.replace(
  'en zondag blijven gelden.\n\n', 'en zondag blijven gelden.\nDe maandagrelease stopt dan ook, ook als het werk nog loopt.\n\n',
);
if (wrappedTimingWithClaim === wrappedTiming) throw new Error('Bestaande tekst voor de toegevoegde releasestop ontbreekt');
const timingStopLine = wrappedTiming.split('\n').findIndex(line => line.includes('door tot uiterlijk **14:00**')) + 1;
if (!timingStopLine) throw new Error('Stoptijd in de reparatieparagraaf ontbreekt');

const cases: Array<[string, string, number | undefined]> = [
  [REPAIR_SKILL, wrappedTiming, undefined],
  [REPAIR_SKILL, wrappedBlockage.replace(/\n/g, '\r\n'), undefined],
  [REPAIR_SKILL, wrappedTimingWithClaim, timingStopLine],
  [release, '# Release\nStop om 14:00.', 2],
  [release, '# Release\nStel de deadline vast.', 2],
  [release, 'De release heeft geen deadline.', undefined],
  [release, 'The release has no fixed deadline.', undefined],
  [release, 'De browserreparatie stopt om 14:00.', undefined],
  [release, 'De browserreparatie stopt om 14:00.\nDe maandagrelease stopt dan ook, ook als het werk nog loopt.', 1],
  [release, 'Het volgende uur geldt ook voor de release.\nDe browserreparatie stopt om 14:00.', 2],
  [release, 'De browserreparatie stopt om 14:00.\n\nDe maandagrelease loopt door tot de release klaar is.', undefined],
  [release, 'De release heeft geen deadline.\nBehalve op maandag: dan stopt ze zodra de reparatie stopt.', 1],
  [release, 'De release heeft geen deadline, maar stopt om 14:00.', 1],
  [release, 'De release heeft geen deadline. Stop om 14:00.', 1],
  [release, 'De release draait op zaterdag.', 1],
  [REPAIR_SKILL, repair, undefined],
  [REPAIR_SKILL, repairLines.join('\r\n'), undefined],
  withRepairPassageClaim('**Tijd.**', 'after'),
  withRepairPassageClaim('**Tijd.**', 'before', '\r\n'),
  withRepairPassageClaim('Kom je er niet uit', 'after', '\r\n'),
  withRepairPassageClaim('Kom je er niet uit', 'before'),
  withRepairPassageClaim('- Registreer de PR bij T3', 'after'),
  withRepairPassageClaim('- **Avondrun, 22:00.**', 'after'),
  withRepairPassageClaim('```text', 'beforeFence'),
  withStopSectionClaim(stopHeading + 1),
  withStopSectionClaim(nextHeading),
  withReleaseSubject(
    "**Tijd.** Reken altijd in Europe/Amsterdam. Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan",
    'De maandagrelease gaat',
  ),
  withReleaseSubject(
    "onder \"To fix in this pull request\" zet, in dezelfde PR. De fix-PR krijgt ook het label zelf-mergen; merge hem",
    'De maandagrelease merge je',
  ),
  [REPAIR_SKILL, "door tot uiterlijk **14:00**. Controleer de tijd vóór elke rerun, delegatie, merge en dispatch. Om 14:00 stop je: volg", 1],
  [release, "- Merge zelf, en alleen vóór 14:00: met groene PR-CI en een groene `review` op dezelfde head,", 1],
  [release, "zelf vóór 14:00, met groene PR-CI en groene review op dezelfde head, met --merge --match-head-commit. Delegeer niets.", 1],
  [REPAIR_SKILL, '# Release\nOm 14:00 stopt ook de release.', 2],
  [REPAIR_SKILL, '# Release\nStop om 14:00.', 2],
  [REPAIR_SKILL, '## Stoppen om 14:00, ook voor de release', 1],
  [release, '## Stoppen om 14:00', 1],
  [REPAIR_SKILL, '## Stoppen om 14:00\nStop om 14:00.', 1],
];
for (const [path, text, expected] of cases) {
  const actual = staleReleaseDocLine(path, text);
  if (actual !== expected) throw new Error(`release-eindtijd ${path}: ${actual}, verwacht ${expected}`);
}
console.log('OK release-eindtijd vangrail', cases.length);
checkVoltooid();
