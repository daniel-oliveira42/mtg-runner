/**
 * Hard caps against runaway loops (ADR-042). The apply that *would* exceed a
 * cap stops enqueueing and parks `pending: 'loopBreak'` — it does not throw,
 * because an error would roll the whole action back and erase the legal prefix.
 *
 * CR 729 (detect a repeating game state and shortcut N iterations) is out of
 * scope: the table's shortcut is declaring the result, not simulating the loop.
 */
import type { GameState } from './state';

export const MAX_STACK = 256;
export const MAX_TRIGGER_ITEMS = 256;
export const MAX_OBJECTS = 800;
export const MAX_EVENTS_PER_APPLY = 400;
export const MAX_SBA_PASSES = 64;
export const MAX_RESOLUTION_STEPS = 200;
/** Voluntary `declareLoop` is refused below this load so a normal stack cannot end the game. */
export const DECLARE_LOOP_FLOOR = 16;

export type LoopBreakReason = 'stack' | 'triggers' | 'objects' | 'events' | 'sba' | 'resolution' | 'drive';

export function triggerItemCount(state: GameState): number {
  let n = 0;
  for (const b of state.triggerBatches) n += b.items.length;
  return n;
}

export function objectCount(state: GameState): number {
  return Object.keys(state.objects).length;
}

/** Stack items plus triggers waiting to be ordered/stacked — what the table feels as "the loop is growing". */
export function runawayLoad(state: GameState): number {
  return state.stack.length + triggerItemCount(state);
}

export function atCap(state: GameState): boolean {
  return state.stack.length >= MAX_STACK || triggerItemCount(state) >= MAX_TRIGGER_ITEMS || objectCount(state) >= MAX_OBJECTS;
}

export function canDeclareLoop(state: GameState): boolean {
  return runawayLoad(state) >= DECLARE_LOOP_FLOOR || atCap(state);
}

export function isLoopBreakPending(state: GameState): boolean {
  return state.pending?.kind === 'loopBreak';
}
