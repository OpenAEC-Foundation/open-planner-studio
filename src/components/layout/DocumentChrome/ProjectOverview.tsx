import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useDisplayDate } from '@/hooks/displayDate';
import { useAppStore } from '@/state/appStore';
import { useDocumentCards, useDocumentActions, type DocumentCard } from './useDocumentCards';
import { projectOverviewCloseButtonId, projectOverviewCloseFocusTarget } from './projectOverviewFocus';
import './DocumentChrome.css';

export function ProjectOverview() {
  const { t, i18n } = useTranslation(['common', 'menu']);
  const dd = useDisplayDate();
  const open = useAppStore((s) => s.ui.showProjectOverview);
  const cards = useDocumentCards(open);
  const { switchTo, closeWithGuard, chooseNewOrOpenProject, closeOverview } = useDocumentActions();
  const closeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const previousDocumentIds = useRef(cards.map(card => card.id));
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    const currentDocumentIds = cards.map(card => card.id);
    if (!open) {
      previousDocumentIds.current = currentDocumentIds;
      wasOpen.current = false;
      return;
    }

    if (!wasOpen.current) {
      wasOpen.current = true;
      const initialTarget = cards.find(card => card.isActive)?.id ?? currentDocumentIds[0] ?? null;
      if (initialTarget) closeButtonRefs.current.get(initialTarget)?.focus({ preventScroll: true });
      previousDocumentIds.current = currentDocumentIds;
      return;
    }

    const removedDocumentId = previousDocumentIds.current.find(
      documentId => !currentDocumentIds.includes(documentId),
    ) ?? null;
    const focusTarget = projectOverviewCloseFocusTarget(
      previousDocumentIds.current,
      currentDocumentIds,
      removedDocumentId,
    );
    previousDocumentIds.current = currentDocumentIds;
    if (focusTarget) closeButtonRefs.current.get(focusTarget)?.focus({ preventScroll: true });
  }, [cards, open]);

  if (!open) return null;

  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  const onCard = (card: DocumentCard) => {
    if (!card.isActive) switchTo(card.id);
    closeOverview();
  };

  return (
    <div
      onClick={closeOverview}
      data-ops-overview
      style={{
        position: 'absolute', inset: 0, zIndex: 70,
        background: 'rgba(15,16,20,0.72)', backdropFilter: 'blur(3px)',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        paddingBlock: 'min(10vh, 84px) 24px', overflowY: 'auto', animation: 'ops-fade 0.12s ease-out',
      }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ width: 760, maxWidth: '92%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
            <span className="!text-title" style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: '#fff' }}>
              {t('documents.overviewTitle')}
            </span>
            <span className="!text-body" style={{ color: 'rgba(255,255,255,0.55)' }}>
              {t('documents.openBadge', { count: cards.length })} · {t('documents.live')} · {t('documents.switchHint')}
            </span>
          </div>
          <button
            onClick={() => { chooseNewOrOpenProject(); closeOverview(); }}
            title={t('documents.newOrOpenTitle')}
            className="!text-large"
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'var(--theme-accent)', color: 'var(--theme-accent-on)',
              border: 'none', borderRadius: 'var(--radius-md)', padding: '7px 13px',
              fontWeight: 600, cursor: 'pointer',
            }}
          >
            <Icon id="documents.new-or-open" size={14} />{t('documents.newOrOpenTitle')}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: 12 }}>
          {cards.map((card) => (
            <div
              key={card.id}
              onClick={() => onCard(card)}
              data-ops-overview-card={card.id}
              style={{
                position: 'relative', background: 'var(--theme-surface)',
                border: `1px solid ${card.isActive ? 'var(--theme-accent)' : 'var(--theme-border)'}`,
                borderRadius: 'var(--radius-lg)', padding: 14, cursor: 'pointer',
                boxShadow: 'var(--shadow-card)', overflow: 'hidden',
              }}
            >
              <span style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: 4, background: card.color }} />

              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10, paddingLeft: 6 }}>
                <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span className="!text-heading" style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: 'var(--theme-text)', minWidth: 0, overflowWrap: 'anywhere' }}>
                      {card.title}
                    </span>
                    {card.isActive && (
                      <span className="!text-caption" style={{
                        flex: 'none', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em',
                        color: 'var(--theme-accent-on)', background: 'var(--theme-accent)',
                        borderRadius: 9999, padding: '2px 7px',
                      }}>{t('documents.active')}</span>
                    )}
                    {card.isDirty && (
                      <span style={{ flex: 'none', width: 7, height: 7, borderRadius: 9999, background: 'var(--theme-warning-text)' }} />
                    )}
                  </div>
                  {card.fileName && (
                    <div className="!text-small" style={{ color: 'var(--theme-text-muted)', marginTop: 3, overflowWrap: 'anywhere', fontFamily: "var(--font-code)" }}>
                      {card.fileName}
                    </div>
                  )}
                </div>
                <button
                  ref={(element) => {
                    if (element) closeButtonRefs.current.set(card.id, element);
                    else closeButtonRefs.current.delete(card.id);
                  }}
                  id={projectOverviewCloseButtonId(card.id)}
                  onClick={(e) => { e.stopPropagation(); closeWithGuard(card); }}
                  title={t('close')}
                  aria-label={`${t('close')} ${card.title}`}
                  className="ops-card-close"
                  style={{
                    width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--theme-surface-alt)', border: '1px solid var(--theme-border)',
                    borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: 'var(--theme-text-muted)',
                  }}
                >
                  <Icon id="document.close" size={12} />
                </button>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2 ms-2 mb-2 text-body tabular-nums">
                <strong>{t('documents.progress', { percent: card.completion === undefined ? '—' : percent.format(card.completion) })}</strong>
                <span className="text-text-secondary">
                  {t('menu:ribbon.statusDateValue', { date: (card.showStatusTime ? dd.dateTime : dd.date)(card.statusDate) || '—' })}
                </span>
              </div>

              <div style={{
                position: 'relative', height: 104, background: 'var(--theme-bg)',
                border: '1px solid var(--theme-border-light)', borderRadius: 'var(--radius-md)',
                overflow: 'hidden', marginLeft: 6,
              }}>
                {card.thumb.map((b, i) => (
                  <div key={i} style={{
                    position: 'absolute', height: 6, borderRadius: 2,
                    top: `${b.topPct}%`, left: `${b.leftPct}%`, width: `${b.widthPct}%`, background: b.color,
                  }} />
                ))}
              </div>

              <div className="!text-body" style={{ display: 'flex', gap: 14, marginTop: 11, paddingLeft: 6, color: 'var(--theme-text-dim)' }}>
                <span><b style={{ color: 'var(--theme-text)', fontWeight: 600 }}>{card.taskCount}</b> {t('documents.tasksWord')}</span>
                <span><b style={{ color: 'var(--theme-critical-text)', fontWeight: 600 }}>{card.criticalCount}</b> {t('documents.criticalWord')}</span>
                {card.endDate && <span style={{ marginLeft: 'auto', color: 'var(--theme-text-muted)' }}>{t('menu:status.end')} {dd.dateTime(card.endDate)}</span>}
              </div>
              {card.scheduleStale && (
                <div className="flex items-center gap-1 mt-1 ms-2 text-body" style={{ color: 'var(--theme-warning-text)' }}>
                  <Icon id="status.warning" size={13} />{t('menu:status.scheduleStale')}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
