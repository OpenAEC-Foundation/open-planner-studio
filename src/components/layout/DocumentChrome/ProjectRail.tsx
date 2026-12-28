import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useDocumentCards, useDocumentActions, useRailStats } from './useDocumentCards';
import './DocumentChrome.css';

interface HoverState { id: string; top: number; }

export function ProjectRail() {
  const { t } = useTranslation('common');
  const cards = useDocumentCards();
  const { switchTo, chooseNewOrOpenProject, openOverview } = useDocumentActions();
  const [hover, setHover] = useState<HoverState | null>(null);
  const hovered = cards.find(card => card.id === hover?.id);
  const stats = useRailStats(hover?.id);

  return (
    <div className="ops-rail" data-ops-rail>
      <button className="ops-iconbtn ops-rail-grid" title={t('documents.allProjects')} onClick={openOverview}>
        <Icon id="documents.overview" size={20} />
      </button>
      <div className="ops-rail-sep" />

      {cards.map((card) => (
        <div
          key={card.id}
          className={`ops-rail-item${card.isActive ? ' active' : ''}`}
          style={{ ['--doc-color' as string]: card.color } as React.CSSProperties}
          onClick={() => switchTo(card.id)}
          onMouseEnter={(e) => setHover({ id: card.id, top: e.currentTarget.getBoundingClientRect().top })}
          onMouseLeave={() => setHover((h) => (h?.id === card.id ? null : h))}
          data-ops-rail-item={card.id}
        >
          {card.code}
          {card.isDirty && <span className="ops-rail-dirty" />}
        </div>
      ))}

      <button className="ops-rail-add" title={t('documents.newOrOpenTitle')} onClick={chooseNewOrOpenProject}>
        <Icon id="documents.new-or-open" size={16} />
      </button>

      {hover && hovered && stats && (
        <div className="ops-flyout" style={{ left: 64, top: hover.top }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span className="ops-dot" style={{ ['--doc-color' as string]: hovered.color } as React.CSSProperties} />
            <span className="ops-flyout-name">{hovered.title}</span>
          </div>
          {hovered.fileName && (
            <div className="!text-body" style={{ color: 'var(--theme-text-muted)', marginBottom: 10 }}>{hovered.fileName}</div>
          )}
          <div className="!text-body" style={{ display: 'flex', gap: 14, color: 'var(--theme-text-dim)' }}>
            <span><b style={{ color: 'var(--theme-text)', fontWeight: 600 }}>{stats.taskCount}</b> {t('documents.tasksWord')}</span>
            <span><b style={{ color: 'var(--theme-critical-text)', fontWeight: 600 }}>{stats.criticalCount}</b> {t('documents.criticalWord')}</span>
            {stats.endDate && <span style={{ color: 'var(--theme-text)', fontWeight: 600 }}>{stats.endDate}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
