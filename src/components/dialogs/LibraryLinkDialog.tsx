import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';
import { Select } from '@/components/common/Select';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { LIBRARY_LINK_HELP_ARTICLE_ID } from '@/state/helpArticles';

function connect(links: { kind: 'resource' | 'calendar'; projectId: string; libraryId: string }[]): void {
  void runShowingRefusal('library.connect', { links });
}

function resolve(kind: 'resource' | 'calendar', id: string, keep: 'library' | 'project'): void {
  void runShowingRefusal('library.resolve', { kind, id, keep });
}

export function LibraryLinkDialog() {
  const { t } = useTranslation('common');
  const open = useAppStore((s) => s.ui.showLibraryLinkDialog);
  const setUI = useAppStore((s) => s.setUI);
  const resources = useAppStore((s) => s.resources);
  const calendars = useAppStore((s) => s.calendars);
  const pools = useAppStore((s) => s.pools);
  const companyId = useAppStore((s) => s.project.companyId);
  const computeRecognition = useAppStore((s) => s.computeRecognition);
  const onOpenStatusForResource = useAppStore((s) => s.onOpenStatusForResource);
  const onOpenStatusForCalendar = useAppStore((s) => s.onOpenStatusForCalendar);

  if (!open) return null;
  const close = () => setUI({ showLibraryLinkDialog: false });

  const candidates = companyId ? computeRecognition() : [];
  const withMatch = candidates.filter((c) => c.suggestedPoolId);
  const pool = companyId ? pools[companyId] : undefined;
  const manualOptions = {
    resource: pool?.resources.map(item => ({ value: item.id, label: item.name })) ?? [],
    calendar: pool?.calendars.map(item => ({ value: item.id, label: item.name })) ?? [],
  };

  const deviatedResources = resources.filter((r) => {
    const st = onOpenStatusForResource(r.id); return st === 'deviated' || st === 'removed';
  }).map((r) => ({ id: r.id, name: r.name, status: onOpenStatusForResource(r.id)! }));
  const deviatedCalendars = calendars.filter((c) => {
    const st = onOpenStatusForCalendar(c.id); return st === 'deviated' || st === 'removed';
  }).map((c) => ({ id: c.id, name: c.name, status: onOpenStatusForCalendar(c.id)! }));

  const linkAll = () => connect(withMatch.map((c) => ({ kind: c.kind, projectId: c.projectId, libraryId: c.suggestedPoolId! })));

  return (
    <Dialog
      onCancel={close}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[640px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-library-link-dialog': true }}
    >
      <DialogHeader title={t('companyLibrary.linkTitle')} onClose={close} help={{ articleId: LIBRARY_LINK_HELP_ARTICLE_ID }} />

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 text-small leading-4">
        {candidates.length > 0 && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold" style={{ fontFamily: 'var(--font-heading)' }}>{t('companyLibrary.recognizeHeading')}</h3>
              {withMatch.length > 1 && (
                <button onClick={linkAll} className="btn btn--sm btn--secondary flex items-center gap-1">
                  <Icon id="library.link-recognized" size={12} /> {t('companyLibrary.linkAll')}
                </button>
              )}
            </div>
            <p className="text-text-secondary">{t('companyLibrary.recognizeIntro')}</p>
            <ul className="flex flex-col gap-1">
              {candidates.map((c) => (
                <li key={`${c.kind}-${c.projectId}`} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] border border-border">
                  <span className="flex items-center gap-1.5">
                    <b>{c.projectName}</b>
                    {c.suggestedPoolName
                      ? <span className="text-text-secondary flex items-center gap-1"><Icon id="status.library-suggestion" size={11} /> {t('companyLibrary.suggestedMatch', { name: c.suggestedPoolName })}</span>
                      : <span className="text-text-secondary italic">{t('companyLibrary.noMatch')}</span>}
                  </span>
                  {!c.suggestedPoolId && (
                    <Select
                      value=""
                      options={manualOptions[c.kind]}
                      disabled={manualOptions[c.kind].length === 0}
                      placeholder={t(manualOptions[c.kind].length > 0 ? 'companyLibrary.chooseAndLink' : 'companyLibrary.noLinkItems')}
                      aria-label={t('companyLibrary.chooseLinkFor', { name: c.projectName })}
                      className="w-48 shrink-0"
                      onChange={libraryId => connect([{ kind: c.kind, projectId: c.projectId, libraryId }])}
                    />
                  )}
                  {c.suggestedPoolId && (
                    <button
                      onClick={() => connect([{ kind: c.kind, projectId: c.projectId, libraryId: c.suggestedPoolId! }])}
                      className="btn btn--sm btn--secondary flex items-center gap-1"
                    >
                      <Icon id="library.link-recognized" size={12} /> {t('companyLibrary.linkThis')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(deviatedResources.length > 0 || deviatedCalendars.length > 0) && (
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold" style={{ fontFamily: 'var(--font-heading)' }}>{t('companyLibrary.deviationsHeading')}</h3>
            <p className="text-text-secondary">{t('companyLibrary.deviationsIntro')}</p>
            <ul className="flex flex-col gap-2">
              {[...deviatedResources.map((d) => ({ ...d, kind: 'resource' as const })),
                ...deviatedCalendars.map((d) => ({ ...d, kind: 'calendar' as const }))].map((d) => (
                <li key={`${d.kind}-${d.id}`} className="flex flex-col gap-1.5 px-2 py-2 rounded-[8px] border border-border">
                  <div className="flex items-center justify-between">
                    <b>{d.name}</b>
                    <span className="badge badge--red flex items-center gap-1">
                      <Icon id={d.status === 'removed' ? 'status.library-item-missing' : 'status.library-item-deviated'} size={11} /> {d.status === 'removed' ? t('companyLibrary.notInCompany') : t('companyLibrary.deviates')}
                    </span>
                  </div>
                  {d.status === 'deviated' && (
                    <div className="flex flex-col gap-1">
                      <div className="flex gap-2">
                        <button onClick={() => resolve(d.kind, d.id, 'library')} className="btn btn--sm btn--secondary">{t('companyLibrary.useCompanyValues')}</button>
                        <button onClick={() => resolve(d.kind, d.id, 'project')} className="btn btn--sm btn--secondary">{t('companyLibrary.adoptFileValues')}</button>
                      </div>
                      <span className="text-text-secondary italic">{t('companyLibrary.adoptWarning')}</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {candidates.length === 0 && deviatedResources.length === 0 && deviatedCalendars.length === 0 && (
          <p className="text-text-secondary italic">{t('companyLibrary.upToDate')}</p>
        )}
      </div>

      <div className="flex justify-end gap-3 px-4 py-3 border-t border-border">
        <button onClick={close} className="btn btn--sm btn--primary">{t('companyLibrary.decideLater')}</button>
      </div>
    </Dialog>
  );
}
