import { useEffect } from 'react';
import { useAppStore, type AppState } from '@/state/appStore';
import { isAutoCalcHeld, onAutoCalcReleased } from '@/state/editHold';
import { automaticCalculation, interruptedCalculation, sameScheduleInputs } from '@/state/runtime/interactiveSchedule';

const PAUSE_NOTICE = 'automatic-calculation-paused';

function showInterruption(state: AppState): void {
  const interruption = interruptedCalculation(state);
  const existing = state.ui.notifications.find(n => n.dedupeKey === PAUSE_NOTICE);
  if (existing) state.dismissNotification(existing.id);
  if (!interruption || interruption.retry) return;
  const saving = state.autoSaveToFile && state.autoSaveStart !== 'awaitingEdit' && state.isDirty;
  state.notify({
    severity: 'error', dedupeKey: PAUSE_NOTICE,
    messageKey: saving ? 'notifications.autoSaveCalculationPaused' : 'notifications.scheduleFailed',
    detail: saving ? undefined : interruption.detail,
  });
}

export function useAutoCalcCPM(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const maybeScheduleRun = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const state = useAppStore.getState();
      const reason = automaticCalculation(state);
      if (!reason || reason === 'paused' || reason === 'running' || isAutoCalcHeld()) return;
      const retrying = interruptedCalculation(state)?.retry;
      timer = setTimeout(() => {
        timer = null;
        const s = useAppStore.getState();
        if (automaticCalculation(s) !== reason || isAutoCalcHeld()) return;
        void s.requestCalculation(reason);
      }, retrying ? 1000 : reason === 'recorded' ? 0 : 100);
    };
    const unsub = useAppStore.subscribe((next, prev) => {
      const changed = next.ui.autoCalcCPM !== prev.ui.autoCalcCPM || next.activeDocumentId !== prev.activeDocumentId
        || !sameScheduleInputs(prev, next);
      if (next.calculationInterruptions.length && (changed || next.documents !== prev.documents)) {
        const remaining = next.calculationInterruptions.filter(entry => interruptedCalculation(next, entry.document.id) === entry);
        if (remaining.length !== next.calculationInterruptions.length) useAppStore.setState({ calculationInterruptions: remaining });
      }
      const interruptionChanged = interruptedCalculation(next) !== interruptedCalculation(prev);
      if (interruptionChanged) showInterruption(next);
      if (changed || interruptionChanged || next.calculationPending !== prev.calculationPending) maybeScheduleRun();
    });
    const unsubRelease = onAutoCalcReleased(maybeScheduleRun);
    showInterruption(useAppStore.getState());
    maybeScheduleRun();
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
      unsubRelease();
    };
  }, []);
}
