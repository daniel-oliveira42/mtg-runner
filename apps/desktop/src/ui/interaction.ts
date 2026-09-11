/**
 * What the current prompt lets you touch on the board. Lives apart from the
 * components so editing a component keeps Fast Refresh working.
 */
import type { ObjectId, Seat } from '@mtg-runner/engine';

export interface BlockInteraction {
  /** blocker → attacker */
  assignments: Map<ObjectId, ObjectId>;
  /** blocker → legal attackers (engine-enumerated) */
  canBlock: Map<ObjectId, ObjectId[]>;
  attackers: Set<ObjectId>;
  /** blocker armed by a click, waiting for an attacker click */
  armed: ObjectId | null;
  onArm: (blocker: ObjectId | null) => void;
  onAssign: (blocker: ObjectId, attacker: ObjectId | null) => void;
}

export interface Interaction {
  /** objects the current prompt says are legal choices */
  choosable: Set<ObjectId>;
  selected: Set<ObjectId>;
  onCard?: (objectId: ObjectId) => void;
  /** a decision is open: fade everything that is not a legal choice right now */
  dim?: boolean;
  /**
   * Cards that stay highlighted even though they are not a choice — incoming
   * attackers while you pick blockers. Distinct from `choosable`: no click.
   */
  spotlight?: Set<ObjectId>;
  /**
   * Mana sources clickable to reserve for the next cast/activation (ADR-015).
   * Distinct from `choosable`: reserving is a side option at the priority
   * prompt, not "the decision" itself, so a reservable card is clickable
   * without the choosable outline and without dimming the rest of the board.
   */
  reservable?: Set<ObjectId>;
  /** declare-blockers overlay: arrows + drag from your creature onto an attacker */
  block?: BlockInteraction;
  /**
   * Seats the current prompt lets you click, which today means exactly one
   * thing: picking who an attack goes at, on a table with more than one
   * opponent (ADR-023). The engine enumerates them in
   * `attackers.candidates[].defenders`; the bar just renders them.
   */
  players?: { choosable: Set<Seat>; focused: Seat | null; onPlayer: (seat: Seat) => void };
}

export const NO_INTERACTION: Interaction = { choosable: new Set(), selected: new Set(), onCard: undefined };

/** Live pointer while dragging a block arrow; Table owns this so cards can highlight drop targets. */
export interface BlockDrag {
  from: ObjectId;
  hover: ObjectId | null;
  at: { x: number; y: number };
}
