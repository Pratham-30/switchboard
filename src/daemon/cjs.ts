// Named export of a CJS package that works both bundled and under Vitest.
export function cjsExport<T>(ns: object, key: string): T {
  const direct = (ns as Record<string, unknown>)[key];
  if (direct !== undefined) return direct as T;
  const viaDefault = ((ns as { default?: Record<string, unknown> }).default ?? {})[key];
  if (viaDefault !== undefined) return viaDefault as T;
  throw new Error(`export "${key}" not found`);
}
