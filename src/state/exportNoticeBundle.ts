import type { NotifyInput } from '@/state/slices/types';

export function bundleExportNotices(notices: readonly (NotifyInput | null)[], dedupeKey: string): NotifyInput | null {
  const [primary, ...details] = notices.filter((notice): notice is NotifyInput => notice !== null);
  if (!primary) return null;
  return {
    ...primary,
    dedupeKey,
    replaceOnDedupe: true,
    helpArticleId: primary.helpArticleId,
    detailLines: [
      ...(primary.detailLines ?? []),
      ...details.flatMap(notice => [
        {
          messageKey: notice.messageKey,
          params: notice.params,
          numberParams: notice.numberParams,
          helpArticleId: notice.helpArticleId,
        },
        ...(notice.detailLines ?? []),
      ]),
    ],
    durationMs: details.length > 0 ? Math.max(primary.durationMs ?? 5000, 15000) : (primary.durationMs ?? 5000),
  };
}
