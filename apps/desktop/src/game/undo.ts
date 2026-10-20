import type { Seat } from '@mtg-runner/engine';
import { getSettings } from './settings';
import type { Fact } from './narrative';
import type { RewindAnchor, RewindOutcome } from './protocol';

/** A rewind waiting on the humans whose actions it would undo (`rewindPending`). */
export interface UndoRequest {
  id: number;
  by: Seat;
  to: number;
  waiting: Seat[];
  accepted: Seat[];
}

/** How a request ended without going through, for a short-lived notice. */
export interface UndoNotice {
  id: number;
  by: Seat;
  outcome: Exclude<RewindOutcome, 'accepted'>;
  seat?: Seat;
}

/**
 * "Your last decision": the newest point this turn that this seat's own
 * action produced. Rewinding there takes back that action and everything the
 * table did after it.
 */
export function myUndoAnchor(anchors: readonly RewindAnchor[], you: Seat): RewindAnchor | null {
  for (let i = anchors.length - 1; i >= 0; i--) if (anchors[i]!.seat === you) return anchors[i]!;
  return null;
}

/** What an undo to `to` reads like: the action it lands before, and what other seats lose with it. */
export interface UndoSummary {
  /** the first thing that goes, in the observer's prose — null when nothing visible is written for it */
  first: string | null;
  count: number;
  /** facts about other seats than the requester, oldest first */
  others: Fact[];
}

export function summarizeUndo(facts: readonly Fact[], by: Seat): UndoSummary {
  return {
    first: facts[0]?.translations?.[getSettings().language]?.text ?? facts[0]?.text ?? null,
    count: facts.length,
    others: facts.filter((f) => f.seat !== null && f.seat !== by),
  };
}

/** Facts in an undo that concern `seat`, for "inclui: …" on that seat's prompt. */
export function factsAbout(facts: readonly Fact[], seat: Seat): Fact[] {
  return facts.filter((f) => f.seat === seat);
}
