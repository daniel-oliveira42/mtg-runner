/**
 * Which game a card is drawn in. The hand-played table (`'table'`) runs no
 * script at all, so every card there would read "papelão" — the split between
 * what the engine does and what the table does only means something in the
 * scripted game. Table.tsx provides the mode for everything under it, portals
 * included; outside a game (the deck gallery) there is no provider and the
 * cards keep telling which ones are cardboard.
 */
import { createContext, useContext } from 'react';
import type { PlayMode } from '@mtg-runner/engine';

export const PlayModeContext = createContext<PlayMode | null>(null);

/** false at the hand-played table: no "papelão" chip, no "automático em parte" heading */
export function useShowsScriptSplit(): boolean {
  return useContext(PlayModeContext) !== 'table';
}

/** true at the hand-played table, where nothing clears summoning sickness: its mark would never go away */
export function useHandPlayed(): boolean {
  return useContext(PlayModeContext) === 'table';
}
