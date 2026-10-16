/**
 * Table-wide keyboard shortcuts. Prompt Space/Shift+Space stay in usePrompt;
 * this hook owns the rest and coordinates Escape with batch clear when no
 * overlay is open.
 */
import { useEffect } from 'react';
import { canArmPassTurn, SKIP_AHEAD_OPTIONS } from '../game/autoPass';
import { getSettings, stepCardSize, updateSettings } from '../game/settings';
import type { Table } from '../game/useTable';
import { myUndoAnchor } from '../game/undo';
import { runPromptMulligan, runPromptPrimary } from './promptShortcuts';
import type { PileZone } from './ZoneOverlay';
import { hasDismissLayer, useEscapeAdvance } from './useDismiss';

function typingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function useShortcuts({
  table,
  onToggleManual,
  onToggleTokens,
  onToggleHelp,
  onTogglePile,
  clearBatchSelect,
  batchCount,
  onVistaKey,
}: {
  table: Table;
  onToggleManual: () => void;
  /** N: the token window */
  onToggleTokens?: () => void;
  onToggleHelp: () => void;
  onTogglePile: (zone: PileZone) => void;
  clearBatchSelect: () => void;
  batchCount: number;
  /** 1–4 / 0 switch the focus (vistaKeys.ts); true when the key meant a vista */
  onVistaKey?: (key: string) => boolean;
}): void {
  useEscapeAdvance(table.skipAhead || table.passTurn ? table.cancelAdvance : null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented) return;
      if (typingTarget(e.target)) return;

      if (e.key === '?' || e.key === 'F1') {
        e.preventDefault();
        onToggleHelp();
        return;
      }

      if (e.key === 'F6') {
        e.preventDefault();
        // Starting the advance posts `options`; the worker/host auto-passes
        // the open priority window. A second pass with the UI's decisionId races
        // that resume and lands as `stale decision`.
        table.startPassTurn();
        return;
      }

      // no priority to hold or skip at the hand-played table: H, E, B and R are free there
      const handPlayed = table.snapshot.view?.play === 'table';

      if (!handPlayed && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const option = SKIP_AHEAD_OPTIONS.find((o) => o.key.toLowerCase() === e.key.toLowerCase());
        if (option) {
          if (table.connected && canArmPassTurn(table.snapshot.pending, table.youSeat)) {
            e.preventDefault();
            table.startSkipAhead(option.mode);
          }
          return;
        }
      }

      if (onVistaKey && !e.ctrlKey && !e.metaKey && !e.altKey && onVistaKey(e.key)) {
        e.preventDefault();
        return;
      }

      // = / − : the cards of your field a size up or down (settings, polimento §4.10)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-')) {
        e.preventDefault();
        updateSettings({ cardSize: stepCardSize(getSettings().cardSize, e.key === '-' ? -1 : 1) });
        return;
      }

      if (e.key === 'Enter') {
        if (runPromptPrimary()) {
          e.preventDefault();
        }
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        if (runPromptMulligan()) {
          e.preventDefault();
        }
        return;
      }

      if (!handPlayed && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        table.setHold(!table.holdPriority);
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        if (table.snapshot.queued > 0) {
          e.preventDefault();
          table.flush();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        // "your last decision", same as the topbar button: everything since
        // goes with it, at once or after whoever else acted since accepts
        const mine = myUndoAnchor(table.anchors, table.youSeat);
        if (mine && !table.rewindRequest) table.rewind(mine.seq);
        return;
      }

      if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        onToggleManual();
        return;
      }

      if (onToggleTokens && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        onToggleTokens();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'c' || e.key === 'C' || e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        onTogglePile(e.key === 'c' || e.key === 'C' ? 'graveyard' : 'exile');
        return;
      }

      if (e.key === 'Escape') {
        // An open menu/panel takes Escape first (useDismiss.ts); only clear the
        // batch when nothing is open, so dismissing CardMenu does not wipe a
        // selection mid-build.
        if (!hasDismissLayer() && batchCount > 0) {
          e.preventDefault();
          clearBatchSelect();
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [table, onToggleManual, onToggleTokens, onToggleHelp, onTogglePile, clearBatchSelect, batchCount, onVistaKey]);
}
