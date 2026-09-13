/**
 * Four identities, four jobs. See docs/ARCHITECTURE.md ("Identidade").
 *
 * - PrintId  — Scryfall printing id. Art/layout only. Never used by rules.
 * - OracleId — rules identity, stable across printings. Loads the script.
 * - CardId   — the physical card in THIS game. Stable from start to end.
 *              Used by the UI as `layoutId`, by commander tracking and by undo.
 * - ObjectId — the rules object. Regenerated on every zone change (CR 400.7).
 *              This is what spells and abilities target.
 *
 * CardId/ObjectId are integer counters owned by GameState so that replaying
 * the same action log with the same seed yields the same ids (determinism).
 */
export type PrintId = string;
export type OracleId = string;
export type CardId = number;
export type ObjectId = number;
export type Seat = number;

export interface Counters {
  card: number;
  object: number;
  decision: number;
  stackItem: number;
  modifier: number;
  emblem: number;
}

export const initialCounters = (): Counters => ({
  card: 1,
  object: 1,
  decision: 1,
  stackItem: 1,
  modifier: 1,
  emblem: 1,
});
