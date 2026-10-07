import type { Seat } from '@mtg-runner/engine';
import type { YieldPolicy } from './autoPass';
import type { FromWorker } from './protocol';

/** Browser storage contains preferences, never one-shot commands. */
export function yieldPreferences(policy: YieldPolicy): YieldPolicy {
  return { ...policy, passTurn: false, passTurnFrom: undefined, skipAhead: undefined, holdOnce: false };
}

/** An old completion/acknowledgement must not change a newer command. No options echo. */
export function applySkipAheadStatus(
  policy: YieldPolicy,
  youSeat: Seat,
  status: Extract<FromWorker, { type: 'skipAheadStatus' }>,
): YieldPolicy {
  if (status.seat !== youSeat || status.id !== policy.skipAhead?.id || status.mode !== null) return policy;
  return { ...policy, skipAhead: undefined, holdOnce: status.holdOnce };
}
