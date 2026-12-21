import { isP6DialogDefaultLeveling } from '@/services/leveling/levelingInput';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};

{
  const defaults = { preserveScheduledDates: true, levelAllResources: true, priority: [{ field: 'priority_type', direction: 'ASC' as const }] };
  eq('3a dialoogdefaults herkend', isP6DialogDefaultLeveling(defaults), true);
  eq('3b afwijkingen niet', [
    { ...defaults, preserveScheduledDates: false },
    { ...defaults, levelAllResources: undefined },
    { ...defaults, priority: [] },
    { ...defaults, priority: [{ field: 'early_start_date', direction: 'ASC' as const }] },
    { ...defaults, resources: [{ resourceId: 'r1' }] },
  ].map(isP6DialogDefaultLeveling), [false, false, false, false, false]);
}

if (diffs.length > 0) {
  for (const diff of diffs) console.log(`XX  ${diff}`);
  console.log(`XX  leveling-input: ${diffs.length}/${checks} checks GEFAALD`);
  process.exit(1);
}
console.log(`OK  leveling-input: alle checks groen (${checks})`);
checkVoltooid();
