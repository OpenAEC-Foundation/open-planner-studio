import { ifcForeignContentEnabled, type FeatureFlagValues } from '@/utils/featureFlags';
import type { DocumentFileFormat, TargetFingerprint } from './documentContractTypes';

export function versionGuarded(featureFlags: Readonly<FeatureFlagValues>, format: DocumentFileFormat, known?: TargetFingerprint | null): boolean {
  return known?.autoSave === true || format === 'ifcx' || ifcForeignContentEnabled(featureFlags);
}

export function clearUnguardedDocumentMarkers(
  s: {
    documents: Array<{
      id: string;
      changedOnDisk?: true;
      payload: { fileFormat: DocumentFileFormat; knownTargetFingerprint: TargetFingerprint | null } | null;
    }>;
    activeDocumentId: string;
    fileFormat: DocumentFileFormat;
    knownTargetFingerprint: TargetFingerprint | null;
  },
  featureFlags: Readonly<FeatureFlagValues>,
): void {
  for (const document of s.documents) {
    const current = document.id === s.activeDocumentId ? s : document.payload;
    if (current && versionGuarded(featureFlags, current.fileFormat, current.knownTargetFingerprint)) continue;
    if (document.payload) document.payload.knownTargetFingerprint = null;
    delete document.changedOnDisk;
  }
}
