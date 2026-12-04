import type { OwnLine } from './ownLine';

export const IFC_MERGE_COMPARISON = typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__;

export function mergeBaselineQuoteModes(lines: readonly OwnLine[]): string {
  return JSON.stringify(lines.map(({ literalQuoteArgs, ...line }) => ({
    ...line, literalQuoteArgs: [...literalQuoteArgs ?? []].sort((a, b) => a - b),
  })));
}
