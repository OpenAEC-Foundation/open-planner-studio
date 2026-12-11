export const REPAIR_SKILL = ".claude/skills/browsertests-repareren/SKILL.md";

const repairStopParagraphs = new Set([
  [
    "**Tijd.** Reken altijd in Europe/Amsterdam. Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan",
    "door tot uiterlijk **14:00**. Controleer de tijd vóór elke rerun, delegatie, merge en dispatch. Om 14:00 stop je: volg",
    "*Stoppen om 14:00*. Het issue blijft dan open en de release wacht erop; de release zelf heeft geen eindtijd",
    "(besluit Ethan, 2026-11-09). De weekendstop (zaterdag 23:00 tot maandag 01:00) en zondag blijven gelden.",
  ].join(" "),
  [
    "Kom je er niet uit (een BLOKKEERT van de review, of een rode CI die je niet zelf kunt herstellen), zet dan als laatste",
    "opmerking in het issue een tekst die begint met `REPARATIE GEBLOKKEERD`, gevolgd door de reden. De release leest",
    "daaraan dat ze niet langer hoeft te wachten (zie *Eerst: browsertests* in de release-skill). Een gewone stand bij het",
    "stoppen om 14:00 begint daar niet mee.",
  ].join(" "),
]);

const repairStopPassages = [
  [
    "- Registreer de PR bij T3 en noem hem in het issue.",
    "- Zet elke VERVOLG als genummerd punt in `knownbugs.md` op de fixbranch, vóór je de PR als klaar markeert. Elke",
    "  nieuwe commit krijgt opnieuw CI en review. Wat de reviewer zelf al in een vervolg-issue zet, hoort niet nog eens",
    "  in `knownbugs.md`.",
    "- Markeer de PR als klaar. De automatische reviewer leest hem na zodra de PR-CI groen is; zijn oordeel is de status",
    "  `review`. Fix wat hij onder \"To fix in this pull request\" zet, in dezelfde PR.",
    "- Merge zelf, en alleen vóór 14:00: met groene PR-CI en een groene `review` op dezelfde head,",
    "  `gh pr merge \"$PR\" --repo \"$REPO\" --merge --match-head-commit \"$HEAD\"`. `--admin` werkt niet meer op main.",
    "- Hapert een andere test op de fix-PR: die telt ook als rood. Neem hem mee in deze job.",
    "- Wacht op de groene `ci.yml`-pushrun op de merge-SHA. Rood: herstel dit op dezelfde manier.",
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
    "- **Avondrun, 22:00.** Start `gh workflow run ci.yml --ref main`, volgt de run en leest de browsercontrole. Rood:",
    "  open het issue `Browsertests repareren` met het label `browsertests-reparatie` en repareer niet 's nachts. De laatste",
    "  browserrun vóór de maandagrelease is die van zaterdag 22:00.",
    "- **Ochtendreparatie, 08:00.** Is er een open issue, dan repareert deze taak volgens deze skill, tot uiterlijk 14:00",
    "  dezelfde dag. Is er geen, dan is dat één regel in het eindrapport.",
  ],
  [
    "```text",
    "Dit is de geplande reparatie van de browsertests van Open Planner Studio (besluit van de eigenaar, 2026-10-31). Jij bent alleen de doorgever. Doe het werk NIET zelf, lees geen code en stel geen vragen; het Claude-budget van de eigenaar is laag.",
    "",
    "Stap 1. Roep `delegate_task` aan (t3-code MCP) met:",
    "- target: providerInstanceId `codex`, model `gpt-6.2-sol`, options `{\"reasoningEffort\":\"xhigh\"}`. Is dat model \"at capacity\", probeer dan `gpt-6-sol` met dezelfde options.",
    "- isolation `worktree`, mode `async`, role `implementation`, title `Browsertests repareren`, clientRequestId `ops-browsertests-repareren-<datum van vandaag JJJJ-MM-DD>`.",
    "- task: de tekst tussen de lijnen hieronder, letterlijk.",
    "",
    "Stap 2. Beëindig je beurt. Als de taak klaar is word je gewekt. Geef dan in het Nederlands, kort (ASD-STE100), het eindrapport door. Groen: één regel. Rood: wat er rood was, de fix-PR's, de reviews, de VERVOLG-punten en de bewijsrun. Staat er na de taak nog iets rood, zet dat dan bovenaan, voor Ethan. Zeg op welk model de agent draaide. Start geen tweede taak.",
    "",
    "----------",
    "Voer op aia09-mp50 de reparatie van de browsertests van Open Planner Studio uit (repo OpenAEC-Foundation/open-planner-studio).",
    "Je werkt zonder de eigenaar. Stel geen vragen.",
    "Haal eerst origin/main op. Lees daaruit AGENTS.md, .claude/rules/ci-release.md, .claude/rules/tests.md",
    "en .claude/skills/browsertests-repareren/SKILL.md. Volg die skill volledig, ook de delen van",
    ".claude/skills/release/referentie.md waarnaar hij verwijst.",
    "Lees de browsercontrole: node scripts/release-ci-check.mjs --browser met de SHA van origin/main.",
    "Dat is dezelfde controle als in de gate; kies geen eigen run. Loopt de run nog, wacht dan hoogstens 2 uur.",
    "Is er geen run, of is hij niet afgemaakt, start hem dan zelf met gh workflow run ci.yml --ref main en volg die.",
    "Groen: één regel in het eindrapport, klaar. Geen PR.",
    "Niet groen: open meteen het issue met de titel Browsertests repareren en het label browsertests-reparatie.",
    "Dat issue is het enige signaal aan de release. Sluit het pas na de groene bewijsrun.",
    "Repareer alles wat rood is. Kleinste fix-PR vanaf main, met het label browsertests.",
    "Een haperende test telt ook als rood. gh run rerun --failed is alleen diagnose. Wordt de test bij opnieuw",
    "draaien groen, dan is hij nog niet gerepareerd: maak de test of de code stabiel, met een fix-PR.",
    "Geen test overslaan, geen check verzwakken, geen retries erbij om het rood te verbergen.",
    "Zet VERVOLG-punten in knownbugs.md op de fixbranch vóór je de fix-PR als klaar markeert; wat de reviewer al in een",
    "vervolg-issue zet, niet nog eens. Markeer de fix-PR dan als klaar. De automatische reviewer leest hem na; fix wat hij",
    "onder \"To fix in this pull request\" zet, in dezelfde PR. De fix-PR krijgt ook het label zelf-mergen; merge hem",
    "zelf vóór 14:00, met groene PR-CI en groene review op dezelfde head, met --merge --match-head-commit. Delegeer niets.",
    "Start na de laatste merge de browserrun op main opnieuw en bewijs dat hij groen is. Dat is het einde van de job.",
    "Geen tag, geen release, geen andere releasestappen. Kom niet aan de gate in release.yml.",
    "Draai zo min mogelijk lokaal. De browsersuite draait in CI, niet op aia. Volg de Node-grenzen uit de skill.",
    "Wees klaar vóór maandag 07:00, de start van de release. Lukt dat niet, ga dan door tot uiterlijk 14:00 Europe/Amsterdam.",
    "Stop dan. Zet bovenaan je eindrapport wat er nog rood is, voor Ethan. Open fix-PR's en het issue blijven staan.",
    "Draai zware runs in de voorgrond of wacht met een echte until-lus; beëindig je beurt niet terwijl je wacht.",
    "----------",
    "```",
  ],
];

function blankOrEdge(line: string | undefined): boolean {
  return !line?.trim();
}

function approvedRepairStopLines(lines: string[]): Set<number> {
  const approved = new Set<number>();
  lines.forEach((line, start) => {
    if (blankOrEdge(line) || !blankOrEdge(lines[start - 1])) return;
    let end = start + 1;
    while (!blankOrEdge(lines[end])) end++;
    const paragraph = lines.slice(start, end);
    if (!repairStopParagraphs.has(paragraph.join(" "))) return;
    paragraph.forEach((part, offset) => {
      if (staleReleaseEnd.test(part)) approved.add(start + offset);
    });
  });
  for (const passage of repairStopPassages) {
    lines.forEach((_, start) => {
      if (blankOrEdge(lines[start - 1]) && blankOrEdge(lines[start + passage.length])
        && passage.every((line, offset) => line === lines[start + offset])) {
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
  const index = lines.findIndex((line, i) =>
    staleReleaseDay.test(line) || (staleReleaseEnd.test(line)
      && !(blankOrEdge(lines[i - 1]) && blankOrEdge(lines[i + 1]) && safeStandalone.test(line.trim()))
      && !allowedRepairLines.has(i)));
  return index < 0 ? undefined : index + 1;
}
