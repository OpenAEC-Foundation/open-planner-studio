import type { OpenedImport } from '@/services/importTypes';
import { IFC_FOREIGN_OPEN_WARN_MIB, isLargeForeignSource, opensLargeForeignSource } from '@/services/ifc/foreignOpenSize';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { NotificationDetailLine, NotifyInput } from './slices/types';
import { withOpenNoticeSticky } from './openNoticeSticky';

function withLargeLine(notice: NotifyInput | undefined): NotifyInput {
  const line: NotificationDetailLine = { messageKey: 'notifications.ifcForeignOpenLarge', params: { limit: IFC_FOREIGN_OPEN_WARN_MIB } };
  if (notice) return { ...notice, detailLines: [...(notice.detailLines ?? []), line] };
  return { severity: 'info', ...line };
}

export function withLargeForeignOpenNotice(notice: NotifyInput | undefined, parsed: OpenedImport): NotifyInput | undefined {
  return opensLargeForeignSource(parsed) ? withLargeLine(notice) : notice;
}

export function largeForeignSourceNotice(source: IfcSource | null): NotifyInput | undefined {
  return isLargeForeignSource(source) ? withOpenNoticeSticky(withLargeLine(undefined)) : undefined;
}
