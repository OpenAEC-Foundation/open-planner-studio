import { useEffect } from 'react';
import { useAppStore } from '@/state/appStore';
import {
  leftRecordedDatesMode,
  needsExitRecompute,
  restoredFromHistory,
  type RecordedDatesObservation,
} from '@/state/recordedDatesExit';
import { documentContentOf, sameDocumentContent, type DocumentContentRef } from '@/state/documentSaveState';
import { errorText } from '@/utils/errors';

export function useExitRecordedDates(): void {
  useEffect(() => {
    const observe = (): RecordedDatesObservation => {
      const s = useAppStore.getState();
      return {
        documentId: s.activeDocumentId,
        inMode: s.datesAsRecorded,
        scheduleStale: s.scheduleStale,
        history: s.historyEvents,
      };
    };

    let timer: ReturnType<typeof setTimeout> | null = null;
    let target: DocumentContentRef | null = null;
    let prev = observe();

    const calculate = async () => {
      timer = null;
      const current = target;
      const s = useAppStore.getState();
      if (!current || !sameDocumentContent(s, current) || !needsExitRecompute(current.id, observe())) return;
      try {
        const applied = await s.requestCalculation('recorded');
        if (target !== current) return;
        if (!applied) timer = setTimeout(calculate, 0);
        else target = null;
      } catch (error) {
        if (target !== current) return;
        target = null;
        s.notify({ severity: 'error', messageKey: 'notifications.scheduleFailed', detail: errorText(error), dedupeKey: 'cpm-error' });
      }
    };

    const unsub = useAppStore.subscribe(state => {
      const next = observe();
      const left = leftRecordedDatesMode(prev, next);
      if (target && (!needsExitRecompute(target.id, next) || !sameDocumentContent(state, target)
        || restoredFromHistory(prev.history, next.history))) target = null;
      prev = next;
      if (!left) return;
      target = documentContentOf(state, next.documentId);
      if (timer) clearTimeout(timer);
      timer = setTimeout(calculate, 0);
    });

    return () => {
      target = null;
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, []);
}
