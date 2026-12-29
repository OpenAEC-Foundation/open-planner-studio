import { useEffect } from 'react';
import { automaticCalculation } from '@/state/failedSolveGate';
import { useAppStore } from '@/state/appStore';
import { isAutoCalcHeld, onAutoCalcReleased } from '@/state/editHold';
import { sameScheduleInputs } from '@/state/runtime/interactiveSchedule';
import { errorText } from '@/utils/errors';

const PAUSE_NOTICE = 'automatic-calculation-paused';

export function useAutoCalcCPM(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retrying = false;
    let disposed = false;
    const maybeScheduleRun = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const reason = automaticCalculation(useAppStore.getState());
      if (!reason || reason === 'paused' || reason === 'running' || isAutoCalcHeld()) return;
      timer = setTimeout(async () => {
        timer = null;
        const s = useAppStore.getState();
        if (automaticCalculation(s) !== reason || isAutoCalcHeld()) return;
        try {
          await s.requestCalculation(reason);
        } catch (error) {
          const live = useAppStore.getState();
          if (disposed || live.activeDocumentId !== s.activeDocumentId || automaticCalculation(live) !== reason
            || !sameScheduleInputs(s, live)) return;
          if (!retrying && error instanceof DOMException && error.name === 'TimeoutError') {
            retrying = true;
            maybeScheduleRun();
            return;
          }
          useAppStore.setState({ automaticCalculationPaused: true });
          const saving = live.autoSaveToFile && live.autoSaveStart !== 'awaitingEdit' && live.isDirty;
          live.notify({
            severity: 'error', dedupeKey: PAUSE_NOTICE,
            messageKey: saving ? 'notifications.autoSaveCalculationPaused' : 'notifications.scheduleFailed',
            detail: saving ? undefined : errorText(error),
          });
        }
      }, retrying ? 1000 : reason === 'recorded' ? 0 : 100);
    };
    const unsub = useAppStore.subscribe((next, prev) => {
      const changed = next.ui.autoCalcCPM !== prev.ui.autoCalcCPM || next.activeDocumentId !== prev.activeDocumentId
        || !sameScheduleInputs(prev, next);
      if (changed) {
        retrying = false;
        if (next.automaticCalculationPaused) {
          useAppStore.setState({ automaticCalculationPaused: false });
          const notice = next.ui.notifications.find(n => n.dedupeKey === PAUSE_NOTICE);
          if (notice) next.dismissNotification(notice.id);
        }
      }
      if (changed || next.calculationPending !== prev.calculationPending) maybeScheduleRun();
    });
    const unsubRelease = onAutoCalcReleased(maybeScheduleRun);
    maybeScheduleRun();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      unsub();
      unsubRelease();
    };
  }, []);
}
