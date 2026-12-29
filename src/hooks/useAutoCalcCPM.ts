import { useEffect } from 'react';
import { createFailedSolveGate, dueCalculation } from '@/state/failedSolveGate';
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
      const reason = dueCalculation(state, state.ui.autoCalcCPM);
      if (!reason || failedSolve.blocks(state) || state.calculationPending) return;
      if (timer) clearTimeout(timer);
      if (isAutoCalcHeld()) { timer = null; return; }
      timer = setTimeout(async () => {
        timer = null;
        const s = useAppStore.getState();
        if (dueCalculation(s, s.ui.autoCalcCPM) !== reason || failedSolve.blocks(s) || s.calculationPending || isAutoCalcHeld()) return;
        try {
          await s.requestCalculation(reason);
        } catch (error) {
          failedSolve.failed(s);
          s.notify({ severity: 'error', messageKey: 'notifications.scheduleFailed', detail: errorText(error), dedupeKey: 'cpm-error' });
        }
      }, reason === 'recorded' ? 0 : 100);
    };
    const unsub = useAppStore.subscribe((next, prev) => {
      if (next.ui.autoCalcCPM !== prev.ui.autoCalcCPM || next.calculationPending !== prev.calculationPending
        || next.activeDocumentId !== prev.activeDocumentId || !sameScheduleInputs(prev, next)) maybeScheduleRun();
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
