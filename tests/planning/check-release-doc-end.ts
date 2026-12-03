import { readFileSync } from 'node:fs';
import { checkVoltooid } from './checkKit';
import { REPAIR_SKILL, staleReleaseDocLine } from '../../scripts/lib/release-docs-check';

const release = '.claude/skills/release/referentie.md';
const repair = readFileSync(REPAIR_SKILL, 'utf8');
const repairLines = repair.split(/\r?\n/);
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

const cases: Array<[string, string, number | undefined]> = [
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
