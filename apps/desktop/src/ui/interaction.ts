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
}

export const NO_INTERACTION: Interaction = { choosable: new Set(), selected: new Set(), onCard: undefined };
