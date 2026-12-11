
/**
 * De frontmatter van een SKILL.md: het blok tussen een `---`-regel op regel 1 en de volgende
 * `---`-regel. `null` als er geen (gesloten) frontmatter is.
 */
export function skillFrontmatter(text: string): string | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') return null;
  const close = lines.indexOf('---', 1);
  return close === -1 ? null : lines.slice(1, close).join('\n');
}

/** Een gewone (ongequote) YAML-waarde mag niet met een YAML-teken beginnen. */
const PLAIN_SCALAR_BAD_START = /^[[\]{},#&*!|>'"%@`]|^[-?:](\s|$)/;

/** Eén waarde na `sleutel: `: gequote (`'…'` of `"…"`) of gewoon; een fout als tekst. */
function yamlScalar(raw: string, requireQuoted: boolean): { value: string } | { error: string } {
  if (raw === '') return { value: '' };
  if (raw.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'(?:[ \t]+#.*)?$/.exec(raw);
    return m ? { value: m[1].replace(/''/g, "'") } : { error: 'een enkel-gequote waarde sluit niet goed af' };
  }
  if (raw.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"(?:[ \t]+#.*)?$/.exec(raw);
    if (!m) return { error: 'een dubbel-gequote waarde sluit niet goed af' };
    try {
      return { value: JSON.parse(`"${m[1]}"`) as string };
    } catch {
      return { error: 'een dubbel-gequote waarde heeft een onbekende escape' };
    }
  }
  if (PLAIN_SCALAR_BAD_START.test(raw)) return { error: 'een gewone waarde begint met een YAML-teken; zet hem tussen aanhalingstekens' };
  if (/:(\s|$)/.test(raw)) return { error: '": " in een gewone waarde is ongeldige YAML; gebruik een puntkomma of aanhalingstekens' };
  if (/\s#/.test(raw)) return { error: '" #" begint in YAML een commentaar en kort de waarde in; gebruik aanhalingstekens' };
  // Geen eigen YAML-typeherkenning: null, true en getallen zijn zonder quotes geen tekst.
  if (requireQuoted) return { error: 'description moet tekst tussen aanhalingstekens zijn' };
  return { value: raw };
}

/**
 * Lees de frontmatter als YAML: een platte lijst `sleutel: waarde`, elke waarde op één regel, gewoon of
 * gequote. Voor description eisen we quotes, zodat YAML-lezers dezelfde tekstwaarde lezen (knownbug 1003).
 * Er zit geen YAML-parser in de repo en een nieuwe afhankelijkheid is het niet waard (#818); daarom deze
 * strikte lezer. Wat hij niet kent
 * (vervolgregels, `|`/`>`, lijsten), meldt hij als fout in plaats van het te raden.
 */
export function parseSkillFrontmatter(block: string): { values: Record<string, string>; errors: string[] } {
  const values: Record<string, string> = {};
  const errors: string[] = [];
  block.split('\n').forEach((line, i) => {
    const at = `frontmatterregel ${i + 1}`;
    if (line.trim() === '' || /^\s*#/.test(line)) return;
    const m = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (!m) {
      errors.push(`${at} is geen "sleutel: waarde" op één regel (ongeldige of niet ondersteunde YAML): ${JSON.stringify(line)}`);
      return;
    }
    const key = m[1];
    if (Object.prototype.hasOwnProperty.call(values, key)) errors.push(`${at}: de sleutel ${key} staat er twee keer`);
    const parsed = yamlScalar((m[2] ?? '').replace(/[ \t]+$/, ''), key === 'description');
    if ('error' in parsed) errors.push(`${at} (${key}): ${parsed.error}`);
    else values[key] = parsed.value;
  });
  return { values, errors };
}

/** Toets de frontmatter als YAML, `name` (gelijk aan de mapnaam, niet leeg) en `description` (niet leeg). */
export function checkSkillFrontmatter(text: string, dirName: string, label: string): string[] {
  const fm = skillFrontmatter(text);
  if (fm === null) return [`${label}: geen frontmatter (een SKILL.md begint met een ---blok met name en description)`];
  const parsed = parseSkillFrontmatter(fm);
  const diffs: string[] = parsed.errors.map((e) => `${label}: ${e}`);
  const field = (key: string) => parsed.values[key]?.trim();
  const name = field('name');
  if (name === undefined || name === '') diffs.push(`${label}: frontmatter-name ontbreekt of is leeg (verwacht "${dirName}", de mapnaam)`);
  else if (name !== dirName) diffs.push(`${label}: frontmatter-name is "${name}", verwacht "${dirName}" (de mapnaam)`);
  const description = field('description');
  if (description === undefined || description === '') diffs.push(`${label}: frontmatter-description ontbreekt of is leeg (daarop kiest een agent de skill)`);
  return diffs;
}
