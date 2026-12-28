import type { TaskSplitGap, TimephasedContourPeriod } from '@/types/task';
import { splitDayPattern } from '@/engine/scheduler/splitWalk';

export function workDaySlotsToPeriods(
  slotWork: readonly number[], gaps: TaskSplitGap[] | undefined, minutes: number,
  kind: TimephasedContourPeriod['kind'] = 'remaining',
): TimephasedContourPeriod[] {
  const periods: TimephasedContourPeriod[] = [];
  let afterMinutes = 0;
  for (const block of splitDayPattern(gaps, minutes, slotWork.length)) {
    for (let i = 0; i < block.work; i++) {
      periods.push({ afterMinutes, minutes, workMinutes: slotWork[periods.length], kind });
      afterMinutes += minutes;
    }
    afterMinutes += block.gap * minutes;
  }
  return periods;
}
