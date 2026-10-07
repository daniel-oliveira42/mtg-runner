/**
 * Where a pending decision that's yours lives, by kind — never the bottom of
 * the screen (that was the fixed footer, then a bottom-center floating panel,
 * both retired). Table.tsx pairs this with `yourMove`: when it's not your
 * decision this is moot and a small status line in the topbar is all there
 * is. Presentation only — it never changes what usePrompt.tsx renders.
 */
import type { DecisionRequest, PendingSummary } from '@mtg-runner/engine';

export type Placement = 'modal' | 'dock' | 'anchored' | 'sheet';

// Decisions that don't need the board visible underneath: a modal is free to
// cover it. Mulligan and bottom aren't here — the opening-hand stage
// (OpeningHand.tsx) shows them whenever they're open, so they never reach a
// placement at all (usePrompt.tsx renders no node for them).
const MODAL_KINDS = new Set<DecisionRequest['kind']>(['order', 'discard', 'optional']);

// Looking through a library is a full-screen card sheet of its own
// (LibraryOverlays.tsx → CardSheet.tsx): Table.tsx mounts it bare, with no
// prompt wrapper around it.
const SHEET_KINDS = new Set<DecisionRequest['kind']>(['librarySearch', 'arrangeTop']);

// Decisions made *at* the board (casting, activating, attacking, blocking):
// the board has to stay visible, so these live in the topbar dock instead of
// an overlay. Play/cast/single-activate are click-the-highlighted-card, so
// the dock stays shut until something the click cannot cover shows up
// (multi-activate, MDFC land face, combat confirm). Combat itself is
// drag-and-drop straight on the cards (attackAssign.ts/blockAssign.ts/
// CombatArrows.tsx) — the dock only holds the confirmation step.
const DOCK_KINDS = new Set<DecisionRequest['kind']>(['priority', 'attackers', 'blockers']);

/**
 * Everything else (targets/chooseModes/chooseX/payment/enterUntapped/
 * resolveUnscripted/chooseObjects) is `'anchored'`: PromptPanel.tsx already
 * floats it next to the specific card it's about via promptAnchor.ts.
 */
export function placementFor(pending: DecisionRequest | PendingSummary | null): Placement {
  const kind = pending?.kind;
  if (kind && SHEET_KINDS.has(kind)) return 'sheet';
  if (kind && MODAL_KINDS.has(kind)) return 'modal';
  if (kind && DOCK_KINDS.has(kind)) return 'dock';
  return 'anchored';
}
