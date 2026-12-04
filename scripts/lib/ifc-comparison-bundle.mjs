const comparisonPaths = [
  ['vergelijkingsvlag', /__OPS_IFC_MERGE_COMPARISON__/],
  ['vergelijkingsindex', /stepIndexDataForComparison|\.withMergeIndex\b/],
  ['openingsbewijs', /\bopeningReceipt\s*:/],
  ['vergelijking van editintentie', /\b(?:compareMergeIntent|mergeIntentBaseline|rememberMergeComparisonBaseline)\b/],
];

export function assertNoIfcComparison(code, bundle) {
  const found = comparisonPaths.filter(([, pattern]) => pattern.test(code)).map(([label]) => label);
  if (found.length) throw new Error(`XX ${bundle} bevat IFC-vergelijkingscode: ${found.join(', ')}`);
}
