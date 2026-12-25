import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppData } from '@/hooks/useCommand';
import { runner } from '@/state/runCommand';
import { RibbonButton } from '@/components/layout/Ribbon/ribbonPrimitives';

export function AiActivityGroup() {
  const { t } = useTranslation('common');
  const open = useAppData((s) => s.ui.aiActivityOpen);

  return (
    <RibbonButton
      icon={<Icon id="panel.ai-activity" size={24} />}
      label={t('aiActivity.panelButton')}
      active={open}
      onClick={runner('view.panel', { panel: 'aiActivity', open: !open })}
    />
  );
}
