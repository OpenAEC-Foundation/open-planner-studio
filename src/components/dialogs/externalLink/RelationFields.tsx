import { useTranslation } from 'react-i18next';
import type { Direction, RelType } from './types';

interface RelationFieldsProps {
  direction: Direction;
  relType: RelType;
  lag: string;
  anchorPreview: string;
  manual: boolean;
  onDirectionChange: (value: Direction) => void;
  onRelTypeChange: (value: RelType) => void;
  onLagChange: (value: string) => void;
}

export function RelationFields({
  direction, relType, lag, anchorPreview, manual,
  onDirectionChange, onRelTypeChange, onLagChange,
}: RelationFieldsProps) {
  const { t } = useTranslation('task');
  return (
    <>
          {/* Richting / relType / lag (voor beide routes) */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-text-muted">{t('externalLinks.direction')}</span>
              <select className="input" value={direction} onChange={(e) => onDirectionChange(e.target.value as Direction)}>
                <option value="predecessor">{t('externalLinks.directionPredecessor')}</option>
                <option value="successor">{t('externalLinks.directionSuccessor')}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-text-muted">{t('externalLinks.relType')}</span>
              <select className="input" value={relType} onChange={(e) => onRelTypeChange(e.target.value as RelType)}>
                {(['FS', 'SS', 'FF', 'SF'] as RelType[]).map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-text-muted">{t('externalLinks.lag')}</span>
            <input className="input !w-24" type="text" value={lag} onChange={(e) => onLagChange(e.target.value)} placeholder={t('externalLinks.lagPlaceholder')} />
          </label>

          {anchorPreview && !manual && (
            <div className="!text-body text-text-dim">{t('externalLinks.anchorDate')}: <b>{anchorPreview}</b></div>
          )}
    </>
  );
}
