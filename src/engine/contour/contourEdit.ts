import type { TaskSplitGap, TimephasedContourPeriod } from '@/types/task';
import { splitDayPattern } from '@/engine/scheduler/splitWalk';
import {
  CONTOUR_SHAPE_VALUES, periodsFromSlotWork, slotWeightsFromValues,
  type ContourShape,
} from './contourEngine';

export function workDaySlotsToPeriods(
  slotWork: readonly number[],
  gaps: readonly TaskSplitGap[] | undefined,
  slotMinutes: number,
  kind: 'actual' | 'remaining' = 'remaining',
): TimephasedContourPeriod[] {
  const mpd = Math.max(1, slotMinutes);
  if (!gaps || gaps.length === 0) return periodsFromSlotWork(slotWork, mpd, kind);
  const blocks = splitDayPattern([...gaps], mpd, slotWork.length);
  const out: TimephasedContourPeriod[] = [];
  let axisSlot = 0;
  let pos = 0;
  for (const b of blocks) {
    for (let i = 0; i < b.work && pos < slotWork.length; i++, pos++, axisSlot++) {
      out.push({ afterMinutes: axisSlot * mpd, minutes: mpd, workMinutes: Math.max(0, slotWork[pos]), kind });
    }
    axisSlot += b.gap;
  }
  for (; pos < slotWork.length; pos++, axisSlot++) {
    out.push({ afterMinutes: axisSlot * mpd, minutes: mpd, workMinutes: Math.max(0, slotWork[pos]), kind });
  }
  return out;
}

export function shapeSlotWork(shape: ContourShape, totalWorkMinutes: number, slotCount: number): number[] {
  const n = Math.max(0, Math.floor(slotCount));
  if (n === 0) return [];
  const total = Number.isFinite(totalWorkMinutes) && totalWorkMinutes > 0 ? totalWorkMinutes : 0;
  return slotWeightsFromValues(CONTOUR_SHAPE_VALUES[shape], n).map((w) => w * total);
}

export const EDITABLE_CONTOUR_SHAPES: readonly ContourShape[] = [
  'FLAT', 'BACK_LOADED', 'FRONT_LOADED', 'DOUBLE_PEAK', 'EARLY_PEAK', 'LATE_PEAK', 'BELL', 'TURTLE',
];
