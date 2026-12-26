import type { FileFingerprint } from '@/services/ifc/fileFingerprint';

export interface TargetFingerprint extends FileFingerprint {
  readonly origin: 'opened' | 'written';
  readonly plainStep?: true;
}

export type DocumentFileFormat = 'ifc' | 'ifcx';
