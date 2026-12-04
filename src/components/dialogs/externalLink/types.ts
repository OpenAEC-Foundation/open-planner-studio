import type { ExternalLink } from '@/types/task';
import type { ExternalSourceRead } from '@/state/externalSource';
import type { SiteFileInfo } from '@/services/fileAccess/siteHost';

export type Direction = ExternalLink['direction'];
export type RelType = ExternalLink['relType'];

export interface RecentSourceOption {
  id: string;
  name: string;
  path: string;
}

export interface PickedSourceFile {
  source: ExternalSourceRead;
  rememberHandle: () => Promise<void>;
}

export type SiteSourceOption = Pick<SiteFileInfo, 'id' | 'name'>;
