import { tr } from '../../i18n';
/**
 * What a roll reads as, with no three.js attached — the table imports this
 * eagerly, while the 3D model (diceFaces.ts) only arrives with the dice chunk.
 */
export type DieSides = 2 | 6 | 20;

export function dieLabel(sides: DieSides, value: number): string {
  if (sides === 2) return value === 1 ? tr("cara") : tr("coroa");
  return String(value);
}

/** A natural 20 or 1 on the d20 — the only rolls the table celebrates or mourns. */
export function accentOf(sides: DieSides, value: number | null): 'crit' | 'fumble' | null {
  if (sides !== 20 || value === null) return null;
  return value === 20 ? 'crit' : value === 1 ? 'fumble' : null;
}
