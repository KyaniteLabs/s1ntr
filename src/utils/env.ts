const PREFIXES = ['SINTER_', 'LIMINAL_'] as const;
export function mirrorBrandEnv(): void {
  const original = { ...process.env };
  for (const [key, value] of Object.entries(original)) {
    const source = PREFIXES.find(prefix => key.startsWith(prefix));
    if (!source || value === undefined) continue;
    const base = key.slice(source.length);
    if (!base) continue;
    const target = source === 'SINTER_' ? 'LIMINAL_' : 'SINTER_';
    const counterpart = target + base;
    if (original[counterpart] !== undefined) continue;
    if (base.endsWith('_BASE_URL') && original[target + base.replace(/_BASE_URL$/, '_API_KEY')] !== undefined) { continue; }
    if (base.endsWith('_API_KEY')) {
      const endpointName = base.replace(/_API_KEY$/, '_BASE_URL');
      const targetEndpoint = original[target + endpointName];
      if (targetEndpoint !== undefined && targetEndpoint !== original[source + endpointName]) continue;
    }
    process.env[counterpart] = value;
  }
}
mirrorBrandEnv();
export function env(key: string): string | undefined {
  return process.env[`SINTER_${key}`] ?? process.env[`LIMINAL_${key}`];
}
