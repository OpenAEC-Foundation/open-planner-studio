import { ifcForeignContentEnabled, type FeatureFlagValues } from '@/utils/featureFlags';
import type { DocumentFileFormat } from './documentContractTypes';

export function versionGuarded(featureFlags: Readonly<FeatureFlagValues>, format: DocumentFileFormat): boolean {
  return format === 'ifcx' || ifcForeignContentEnabled(featureFlags);
}

export function clearUnguardedDocumentMarkers(
  s: {
    documents: Array<{
      id: string;
      changedOnDisk?: true;
      payload: { fileFormat: DocumentFileFormat; knownTargetFingerprint: unknown } | null;
    }>;
    activeDocumentId: string;
    fileFormat: DocumentFileFormat;
  },
  featureFlags: Readonly<FeatureFlagValues>,
): void {
  for (const document of s.documents) {
    const format = document.id === s.activeDocumentId ? s.fileFormat : document.payload?.fileFormat ?? 'ifc';
    if (versionGuarded(featureFlags, format)) continue;
    if (document.payload) document.payload.knownTargetFingerprint = null;
    delete document.changedOnDisk;
  }
}
