/**
 * Where a pending decision's floating panel should sit: the card it's about,
 * or null when there isn't one (PromptPanel then falls back to a small fixed
 * panel in a top corner — see `.prompt-panel--fallback`). This is
 * presentation only — it never changes what usePrompt.tsx renders, only
 * where PromptPanel puts it.
 */
import { isFullDecision, type DecisionRequest, type ObjectId, type PendingSummary } from '@mtg-runner/engine';

export function pendingAnchor(pending: DecisionRequest | PendingSummary | null): ObjectId | null {
  if (!pending || !isFullDecision(pending)) return null;
  switch (pending.kind) {
    case 'targets':
    case 'chooseModes':
    case 'chooseX':
    case 'payment':
      return pending.context.objectId ?? null;
    case 'enterUntapped':
    case 'resolveUnscripted':
      return pending.objectId;
    case 'chooseObjects':
      return pending.forCost?.objectId ?? null;
    default:
      return null;
  }
}
