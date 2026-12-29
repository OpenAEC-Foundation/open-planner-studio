import { useEffect } from 'react';
import { createFailedSolveGate } from '@/state/failedSolveGate';
import { useAppStore } from '@/state/appStore';
import { isAutoCalcHeld, onAutoCalcReleased } from '@/state/editHold';
import { sameScheduleInputs } from '@/state/runtime/interactiveSchedule';
import { errorText } from '@/utils/errors';

export function useAutoCalcCPM(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const failedSolve = createFailedSolveGate(useAppStore.getState());
    const maybeScheduleRun = () => {
      const state = useAppStore.getState();
      if (failedSolve.blocks(state) || !state.ui.autoCalcCPM || !state.scheduleStale || state.calculationPending) return;
      if (timer) clearTimeout(timer);
      if (isAutoCalcHeld()) { timer = null; return; }
      timer = setTimeout(async () => {
        timer = null;
        const s = useAppStore.getState();
        if (failedSolve.blocks(s) || !s.ui.autoCalcCPM || !s.scheduleStale || s.calculationPending || isAutoCalcHeld()) return;
        try {
          await s.requestCalculation('automatic');
        } catch (error) {
          failedSolve.failed(s);
          s.notify({ severity: 'error', messageKey: 'notifications.scheduleFailed', detail: errorText(error), dedupeKey: 'cpm-error' });
        }
      }, 100);
    };
    const unsub = useAppStore.subscribe((next, prev) => {
      if (next.ui.autoCalcCPM !== prev.ui.autoCalcCPM || next.calculationPending !== prev.calculationPending
        || !sameScheduleInputs(prev, next)) maybeScheduleRun();
    });
    const unsubRelease = onAutoCalcReleased(maybeScheduleRun);
    maybeScheduleRun();
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
      unsubRelease();
    };
  }, []);
}
