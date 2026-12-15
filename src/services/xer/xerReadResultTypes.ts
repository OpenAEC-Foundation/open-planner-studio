import type { ImportResult, XerImportMetadata } from '../importTypes';

export interface XerReadResult extends ImportResult {
  xer: XerImportMetadata;
}
