export function esbuildNodeDefines(instance, extra = {}) {
  return {
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
    'import.meta.env.MODE': '"production"',
    '__OPS_IFC_MERGE_COMPARISON__': 'false',
    'globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__': 'false',
    ...extra,
    '__OPS_DEV_INSTANCE__': JSON.stringify(instance),
  };
}
