/**
 * Table-wide keyboard shortcuts. Prompt Space/Shift+Space stay in usePrompt;
 * this hook owns the rest and coordinates Escape with batch clear when no
 * overlay is open.
 */
import { useEffect } from 'react';
import { canArmPassTurn, SKIP_AHEAD_OPTIONS } from '../game/autoPass';
import type { Table } from '../game/useTable';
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
  onToggleHelp,
  onTogglePile,
  clearBatchSelect,
  batchCount,
}: {
  table: Table;
  onToggleManual: () => void;
  onToggleHelp: () => void;
  onTogglePile: (zone: PileZone) => void;
  clearBatchSelect: () => void;
  batchCount: number;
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
        // Disarming is never gated: with F6 live the host auto-passes every
        // window, so waiting for one to cancel in would be a trap.
        if (table.passTurn) {
          table.setPassTurn(false);
          return;
        }
        // Arming passTurn posts `options`; the worker/host resume() auto-passes
        // the open priority window. A second pass with the UI's decisionId races
        // that resume and lands as `stale decision`.
        if (canArmPassTurn(table.snapshot.pending, table.youSeat)) table.setPassTurn(true);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const option = SKIP_AHEAD_OPTIONS.find((o) => o.key.toLowerCase() === e.key.toLowerCase());
        if (option) {
          if (table.connected && canArmPassTurn(table.snapshot.pending, table.youSeat)) {
            e.preventDefault();
            table.startSkipAhead(option.mode);
          }
          return;
        }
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

      if (e.key === 'h' || e.key === 'H') {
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
        // "your last decision": the newest history point this seat's own
        // action produced (ADR-045) — everything auto-passed since then goes
        // with it, and the table gets a rewound banner naming what was undone
        const mine = [...table.anchors].reverse().find((a) => a.seat === table.youSeat);
        if (mine) table.rewind(mine.seq);
        return;
      }

      if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        onToggleManual();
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
  }, [table, onToggleManual, onToggleHelp, onTogglePile, clearBatchSelect, batchCount]);
}
