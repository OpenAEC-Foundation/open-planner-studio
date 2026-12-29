import type { RecordedDatesState } from '@/engine/scheduler/recordedDates';

export function markScheduleStale(state: {
  scheduleStale: boolean;
  datesAsRecorded: boolean;
}): void {
  if (state.datesAsRecorded) return;
  state.scheduleStale = true;
}

export function markDateMutation(state: {
  scheduleStale: boolean;
  datesAsRecorded: boolean;
  recordedDates: RecordedDatesState | null;
  recordedRecalcPending?: boolean;
}): void {
  if (state.datesAsRecorded) {
    state.recordedRecalcPending = true;
    state.datesAsRecorded = false;
    state.recordedDates = null;
  }
  markScheduleStale(state);
}
