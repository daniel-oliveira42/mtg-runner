/**
 * Format overlays. Commander is itself a layer over the base rules; Horde is
 * another. The engine reads these hooks instead of hardcoding 40 life.
 *
 * HORDE (M4) — the format's rules, so the overlay has a spec to implement:
 *   - the Horde seat has no life total, no hand and no mana;
 *   - on its turn it reveals cards from the top of its library until it reveals
 *     a non-token card, then casts all of them for free;
 *   - Horde creatures have haste and must attack each combat;
 *   - damage dealt to the Horde mills that many cards; it loses when its
 *     library is empty and it controls no creatures;
 *   - survivors get a number of free turns before the Horde's first turn.
 * Implementation plan: a `HordeController` plus hooks `onTurnStart` (reveal &
 * cast), `mustAttackWithAll`, `damageToPlayer` (mill instead of life).
 */
export interface Ruleset {
  id: 'commander' | 'freeform' | 'horde';
  startingLife(playersCount: number): number;
  usesCommandZone: boolean;
  /** null = commander damage never loses */
  commanderDamageLoss: number | null;
  skipFirstDraw(playersCount: number): boolean;
}

export const COMMANDER: Ruleset = {
  id: 'commander',
  startingLife: () => 40,
  usesCommandZone: true,
  commanderDamageLoss: 21,
  skipFirstDraw: (n) => n === 2, // CR 103.8a; multiplayer draws (103.8c)
};

export const FREEFORM: Ruleset = {
  id: 'freeform',
  startingLife: () => 20,
  usesCommandZone: false,
  commanderDamageLoss: null,
  skipFirstDraw: (n) => n === 2,
};

export function getRuleset(id: string): Ruleset {
  switch (id) {
    case 'commander':
      return COMMANDER;
    case 'freeform':
      return FREEFORM;
    case 'horde':
      throw new Error('Horde overlay is M4 — see rules/format.ts');
    default:
      throw new Error(`unknown format ${id}`);
  }
}
