const comparisonPaths = [
  ['vergelijkingsvlag', /__OPS_IFC_MERGE_COMPARISON__/],
  ['vergelijkingsindex', /stepIndexDataForComparison|\.withMergeIndex\b/],
  ['openingsbewijs', /\bmergePreparation\s*:/],
  ['vaste O0-klok', /\b(?:Date\.UTC\(\s*(?:2000|2e3)\s*,\s*0\s*,\s*1\s*\)|946684800000\b|9466848e\+?5\b)/i],
  ['alternatieve openingsindex', /\?\s*new\s+[\w$]+\(\s*\{\s*\.\.\.[\w$]+\.data\s*,\s*bytes\s*:[^}]*\}\s*\)\s*:/],
  ['vergelijkingsprotocol', /\b(?:compareMergeIntent|projectPreparation)\b|Mergevoorbereiding: (?:bron, openingsindex en geopende planning horen niet bij elkaar|onbekende protocolversie)/],
  ['genormaliseerde template-identiteit', /\b(?:cfd|act)-comparison-/],
];

export function assertNoIfcComparison(code, bundle) {
  const found = comparisonPaths.filter(([, pattern]) => pattern.test(code)).map(([label]) => label);
  if (found.length) throw new Error(`XX ${bundle} bevat IFC-vergelijkingscode: ${found.join(', ')}`);
}
