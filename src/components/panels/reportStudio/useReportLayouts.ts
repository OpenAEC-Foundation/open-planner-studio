import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { ignoreUnreadable, loadLayouts } from '@/utils/settingsStore';
import { useStoredSettingRefresh } from '@/hooks/useStoredSettingRefresh';
import { builtinLayouts } from '@/components/viewControls/builtinLayouts';
import type { Layout } from '@/types/view';
import type { ReportLayoutsStatus } from '@/components/panels/reports/tableReportScope';

const LAYOUTS_KEY = 'ops-taskGridLayouts';

export interface ReportLayouts {
  layouts: Layout[];
  loaded: boolean;
  status: ReportLayoutsStatus;
}

export function useReportLayouts(): ReportLayouts {
  const { t } = useTranslation('common');
  const [own, setOwn] = useState<Layout[] | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const reload = useCallback(() => {
    void loadLayouts().then(next => {
      setOwn(next);
      setUnreadable(false);
    }, (error: unknown) => {
      setUnreadable(true);
      ignoreUnreadable(error);
    });
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useStoredSettingRefresh(LAYOUTS_KEY, reload);
  const dialogOpen = useAppStore(s => s.ui.showLayoutsDialog);
  const wasOpen = useRef(dialogOpen);
  useEffect(() => {
    if (wasOpen.current && !dialogOpen) reload();
    wasOpen.current = dialogOpen;
  }, [dialogOpen, reload]);
  return useMemo<ReportLayouts>(() => ({
    layouts: [...builtinLayouts(t), ...(own ?? [])],
    loaded: own !== null,
    status: own !== null ? 'loaded' : unreadable ? 'unreadable' : 'loading',
  }), [t, own, unreadable]);
}
