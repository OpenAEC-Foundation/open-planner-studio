import { utf8BomLength } from './foreign/stepScanner';

export interface FileFingerprint {
  readonly sha256: string;
  readonly byteLength: number;
  readonly utf8Bom?: true;
}

export function fileFingerprint(bytes: Uint8Array, sha256: string): FileFingerprint {
  return { sha256, byteLength: bytes.byteLength, ...(utf8BomLength(bytes) > 0 && { utf8Bom: true as const }) };
}
