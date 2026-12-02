export function esbuildNodeDefines(instance, extra = {}) {
  return {
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
    'import.meta.env.MODE': '"production"',
    ...extra,
    '__OPS_DEV_INSTANCE__': JSON.stringify(instance),
  };
}
