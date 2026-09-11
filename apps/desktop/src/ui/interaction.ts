/**
 * What the current prompt lets you touch on the board. Lives apart from the
 * components so editing a component keeps Fast Refresh working.
 */
import type { ObjectId } from '@mtg-runner/engine';

export interface Interaction {
  /** objects the current prompt says are legal choices */
  choosable: Set<ObjectId>;
  selected: Set<ObjectId>;
  onCard?: (objectId: ObjectId) => void;
  /** a decision is open: fade everything that is not a legal choice right now */
  dim?: boolean;
  /**
   * Mana sources clickable to reserve for the next cast/activation (ADR-015).
   * Distinct from `choosable`: reserving is a side option at the priority
   * prompt, not "the decision" itself, so a reservable card is clickable
   * without the choosable outline and without dimming the rest of the board.
   */
  reservable?: Set<ObjectId>;
}

export const NO_INTERACTION: Interaction = { choosable: new Set(), selected: new Set(), onCard: undefined };
