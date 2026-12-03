export const REPAIR_SKILL = ".claude/skills/browsertests-repareren/SKILL.md";

const repairStopPassages = [
  [
    "**Tijd.** Reken altijd in Europe/Amsterdam. Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan",
    "door tot uiterlijk **14:00**. Controleer de tijd vóór elke rerun, delegatie, merge en dispatch. Om 14:00 stop je: volg",
    "*Stoppen om 14:00*. Het issue blijft dan open en de release wacht erop; de release zelf heeft geen eindtijd",
    "(besluit Ethan, 2026-11-09). De weekendstop (zaterdag 23:00 tot maandag 01:00) en zondag blijven gelden.",
  ],
  [
    "- Merge zelf, en alleen vóór 14:00: met groene PR-CI en een groene `review` op dezelfde head,",
    "  `gh pr merge \"$PR\" --repo \"$REPO\" --merge --match-head-commit \"$HEAD\"`. `--admin` werkt niet meer op main.",
  ],
  [
    "## Stoppen om 14:00",
    "",
    "Doe geen nieuwe merge of dispatch meer. Open fix-PR's blijven staan; door het label `zelf-mergen` merget niemand",
    "ze na de stop. Schrijf de stand in het issue. Het issue blijft",
    "open. Zet bovenaan het eindrapport wat er nog rood is, voor Ethan. De volgende reparatie hervat dit werk: de",
    "ochtendtaak (zie *Taken die nu draaien*), de eerstvolgende dag van maandag tot en met zaterdag om 08:00.",
    "Zaterdag na 23:50 en op zondag werkt niemand; een reparatie die dan nog openstaat, wacht tot maandag 08:00, en de",
    "release wacht zolang op het issue.",
    "",
    "## Blokkade melden",
  ],
  [
    "opmerking in het issue een tekst die begint met `REPARATIE GEBLOKKEERD`, gevolgd door de reden. De release leest",
    "daaraan dat ze niet langer hoeft te wachten (zie *Eerst: browsertests* in de release-skill). Een gewone stand bij het",
    "stoppen om 14:00 begint daar niet mee.",
  ],
  [
    "- **Ochtendreparatie, 08:00.** Is er een open issue, dan repareert deze taak volgens deze skill, tot uiterlijk 14:00",
    "  dezelfde dag. Is er geen, dan is dat één regel in het eindrapport.",
  ],
  [
    "vervolg-issue zet, niet nog eens. Markeer de fix-PR dan als klaar. De automatische reviewer leest hem na; fix wat hij",
    "onder \"To fix in this pull request\" zet, in dezelfde PR. De fix-PR krijgt ook het label zelf-mergen; merge hem",
    "zelf vóór 14:00, met groene PR-CI en groene review op dezelfde head, met --merge --match-head-commit. Delegeer niets.",
    "Start na de laatste merge de browserrun op main opnieuw en bewijs dat hij groen is. Dat is het einde van de job.",
  ],
  [
    "Geen tag, geen release, geen andere releasestappen. Kom niet aan de gate in release.yml.",
    "Draai zo min mogelijk lokaal. De browsersuite draait in CI, niet op aia. Volg de Node-grenzen uit de skill.",
    "Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan door tot uiterlijk 14:00 Europe/Amsterdam.",
    "Stop dan. Zet bovenaan je eindrapport wat er nog rood is, voor Ethan. Open fix-PR's en het issue blijven staan.",
  ],
];

function approvedRepairStopLines(lines: string[]): Set<number> {
  const approved = new Set<number>();
  for (const passage of repairStopPassages) {
    lines.forEach((_, start) => {
      if (passage.every((line, offset) => line === lines[start + offset])) {
        passage.forEach((line, offset) => {
          if (staleReleaseEnd.test(line)) approved.add(start + offset);
        });
      }
    });
  }
  return approved;
}

const safeStandalone = /^(?:de release(?: zelf)? (?:heeft|kent) geen (?:vaste )?deadline|the release has no (?:fixed )?deadline|de browserreparatie stopt om 14:00|browser repair stops at 14:00)\.$/i;
const staleReleaseDay = /zaterdagjob|zaterdagmandaat|volgende zaterdag|draait op zaterdag|Saturday job|next Saturday|(?:alongside|for) (?:that|the next) Saturday/i;
const staleReleaseEnd = /14:00|\bdeadline\b/i;

export function staleReleaseDocLine(path: string, text: string): number | undefined {
  const lines = text.split(/\r?\n/);
  const allowedRepairLines = path === REPAIR_SKILL ? approvedRepairStopLines(lines) : new Set<number>();
  const standaloneParagraph = (i: number) => !lines[i - 1]?.trim() && !lines[i + 1]?.trim();
  const index = lines.findIndex((line, i) =>
    staleReleaseDay.test(line) || (staleReleaseEnd.test(line)
      && !(standaloneParagraph(i) && safeStandalone.test(line.trim()))
      && !allowedRepairLines.has(i)));
  return index < 0 ? undefined : index + 1;
}
