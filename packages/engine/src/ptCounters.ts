/** The note on the one standing modifier `manual.setPowerToughness` keeps per permanent. */
export const PT_CORRECTION = 'manual P/T correction';

/** Canonical names for manual power/toughness counters. */
export function formatPtCounter(power: number, toughness: number): string {
  const signed = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(n)}`;
  return `${signed(power)}/${signed(toughness)}`;
}

export function parsePtCounter(name: string): { power: number; toughness: number } | null {
  const match = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(name.trim().replaceAll('−', '-'));
  if (!match) return null;
  const power = Number(match[1]);
  const toughness = Number(match[2]);
  if (!Number.isSafeInteger(power) || !Number.isSafeInteger(toughness) || (power === 0 && toughness === 0)) return null;
  return { power, toughness };
}

export function normalizeCounterName(name: string): string {
  const trimmed = name.trim();
  const pt = parsePtCounter(trimmed);
  return pt ? formatPtCounter(pt.power, pt.toughness) : trimmed;
}
