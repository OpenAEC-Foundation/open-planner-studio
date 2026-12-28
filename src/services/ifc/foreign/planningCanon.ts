/** Eén maat voor de opgeslagen planning, gedeeld door de merge en zijn proeven (1107).
 * De bestaande canon uit ifcMergeKern: de gewone writer draagt alle planningsvelden en normaliseert
 * opnieuw afgeleide hulp-ids. De bestandskop telt niet mee; de vergelijkingswriter gebruikt één vaste
 * schrijfklok (ook voor owner history, lege planstart en baselines zonder eigen aanmaakdatum).
 * Baselineregels zonder bestaande taak tellen zonder dat taak-id, zoals voorheen (#886).
 * Alleen de bibliotheeklijst resourceCalendars telt op id; haar inhoud wordt ook zonder schrijfafronding vergeleken.
 */
import { writeIFCForComparison, type WriteIFCInput } from '../ifcWriter';
import { ifcStr } from '../ifcPsets';
import { planningIdentityInput } from './planningIdentity';
import { firstById } from '@/utils/firstById';
import { orphanRowsWithoutId } from './sourceForm';

/** Alleen de bibliotheek is op id geordend. Een array blijft een array: dubbele ids verdwijnen niet. */
function calendarInput(input: WriteIFCInput): WriteIFCInput {
  return { ...input, resourceCalendars: [...(input.resourceCalendars ?? [])]
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) };
}

export function planningCanon(input: WriteIFCInput): string {
  const ordered = calendarInput(planningIdentityInput(input));
  const written = writeIFCForComparison(orphanRowsWithoutId(ordered)).split('\n')
    .filter(line => line.startsWith('#')).join('\n');
  // De writer kan kloktijden afronden of een optioneel veld niet schrijven. De bibliotheekinhoud telt hier exact,
  // zonder zo'n schrijfnormalisatie. Alleen object-sleutelvolgorde vervalt; alle geneste arrays blijven op volgorde.
  const exact = JSON.stringify(ordered.resourceCalendars, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
  return `${written}\nresourceCalendars=${exact}`;
}

export function sameWrittenPlanning(a: WriteIFCInput, b: WriteIFCInput): boolean {
  if (a.project.description !== b.project.description && ifcStr(a.project.description) !== ifcStr(b.project.description)) return false;
  if (a.tasks.length === b.tasks.length) {
    for (let i = 0; i < a.tasks.length; i++) {
      const before = a.tasks[i].name, after = b.tasks[i].name;
      if (before && after && before !== after && ifcStr(before) !== ifcStr(after)) return false;
    }
  }
  return planningCanon(a) === planningCanon(b);
}

const isRegeneratedAssignmentId = (path: string, key: string): boolean =>
  key === 'id' && /^planning\.assignments\.\d+$/.test(path);

/** Benoem het eerste verschil met domeinpad en taak-id; de canon bepaalt óf er een verschil is. */
export function planningDifference(a: WriteIFCInput, b: WriteIFCInput): string {
  function first(x: unknown, y: unknown, path: string): string | undefined {
    if (Object.is(x, y)) return;
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      const left = x as Record<string, unknown>, right = y as Record<string, unknown>;
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        if (path === 'planning' && key === 'writeMode') continue; // Routemetadata, geen planningsverschil.
        if (isRegeneratedAssignmentId(path, key)) continue;
        const found = first(left[key], right[key], `${path}.${key}`);
        if (found) return found;
      }
      return;
    }
    return `${path}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`;
  }
  const others = firstById(b.tasks);
  for (const task of a.tasks) {
    const other = others.get(task.id);
    const diff = first(task, other, `taak ${task.id}`);
    if (diff) return diff;
  }
  return first(calendarInput(a), calendarInput(b), 'planning') ?? 'de geschreven planning verschilt';
}
