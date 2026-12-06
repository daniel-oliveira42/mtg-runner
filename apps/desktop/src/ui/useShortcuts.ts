/**
 * Table-wide keyboard shortcuts. Prompt Space/Shift+Space stay in usePrompt;
 * this hook owns the rest and coordinates Escape with batch clear when no
 * overlay is open. The hand-played table has its own map (tableKeymap.ts);
 * the scripted game keeps the one below.
 */
import { useEffect } from 'react';
import { canArmPassTurn, SKIP_AHEAD_OPTIONS } from '../game/autoPass';
import { getSettings, stepCardSize, updateSettings } from '../game/settings';
import type { Table } from '../game/useTable';
import { myUndoAnchor } from '../game/undo';
import { runPromptMulligan, runPromptPrimary } from './promptShortcuts';
import { getKeyPrefs } from '../game/keyPrefs';
import { commandOf, keymapOf, nextTableStep, type CardKey } from './tableKeymap';
import type { PileZone } from './ZoneOverlay';
import { hasDismissLayer, useEscapeAdvance } from './useDismiss';

function typingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** A control that Space activates on its own. */
function pressable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && !!el.closest('button, a[href], summary, [role="button"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="tab"]');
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
  tableKeys,
}: {
  table: Table;
  onToggleManual: () => void;
  /** N: the token window */
  onToggleTokens?: () => void;
  onToggleHelp: () => void;
  onTogglePile: (zone: PileZone) => void;
  clearBatchSelect: () => void;
  batchCount: number;
  /** 1–4 / 0 switch the focus (vistaKeys.ts), Escape at the bottom of the ladder drops it; true when the key meant a vista */
  onVistaKey?: (key: string) => boolean;
  /** the hand-played table's own keys (tableKeymap.ts); absent while its gestures are off */
  tableKeys?: {
    /** true when the key found cards to act on */
    onCardKey: (key: CardKey) => boolean;
    onDraw: () => void;
    onStartTurn: () => void;
    onSelectField: () => void;
    /** one of your macros (game/keyPrefs.ts), by id */
    onMacro: (id: string) => void;
  };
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
      if (handPlayed) {
        tableKey(e);
        return;
      }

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

      if (onVistaKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== 'Escape' && onVistaKey(e.key)) {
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

      if (e.key === 'Escape' && !hasDismissLayer()) {
        // An open menu/panel takes Escape first (useDismiss.ts); only clear the
        // batch when nothing is open, so dismissing CardMenu does not wipe a
        // selection mid-build. With no selection either, it drops the focus.
        if (batchCount > 0) {
          e.preventDefault();
          clearBatchSelect();
        } else if (onVistaKey?.('Escape')) e.preventDefault();
      }
    };

    /** The hand-played table (polimento §3.3): its keys act on the card under the pointer or the selection. */
    const tableKey = (e: KeyboardEvent) => {
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (onVistaKey && plain && e.key !== 'Escape' && onVistaKey(e.key)) {
        e.preventDefault();
        return;
      }
      // + and _ are the counters there: the size is = and − only
      if (plain && (e.key === '=' || e.key === '-')) {
        e.preventDefault();
        updateSettings({ cardSize: stepCardSize(getSettings().cardSize, e.key === '-' ? -1 : 1) });
        return;
      }
      if (e.key === 'Enter') {
        if (runPromptPrimary()) e.preventDefault();
        return;
      }
      if (plain && !e.shiftKey && (e.key === 'm' || e.key === 'M') && runPromptMulligan()) {
        e.preventDefault();
        return;
      }
      const command = commandOf(e, keymapOf(getKeyPrefs()));
      if (command && 'macro' in command) {
        e.preventDefault();
        tableKeys?.onMacro(command.macro);
        return;
      }
      // Space on a focused button or link presses it, as the browser does
      if (command && 'global' in command && command.global === 'nextStep' && pressable(e.target)) return;
      if (command && 'global' in command) {
        e.preventDefault();
        switch (command.global) {
          case 'nextStep': {
            // Space walks the step bar like a click on the next step; from the end step it passes the turn
            const view = table.snapshot.view;
            if (!view || view.over || !table.connected || view.turn.number === 0 || view.turn.active !== table.youSeat) return;
            if (view.turn.step === 'end') return table.startPassTurn();
            const step = nextTableStep(view.turn.step);
            if (step) table.act({ type: 'manual.setStep', seat: table.youSeat, step });
            return;
          }
          case 'undo': {
            const mine = myUndoAnchor(table.anchors, table.youSeat);
            if (mine && !table.rewindRequest) table.rewind(mine.seq);
            return;
          }
          case 'selectField': return tableKeys?.onSelectField();
          case 'draw': return tableKeys?.onDraw();
          case 'startTurn': return tableKeys?.onStartTurn();
          case 'kit': return onToggleManual();
          case 'tokens': return onToggleTokens?.();
          case 'graveyard': return onTogglePile('graveyard');
          case 'exile': return onTogglePile('exile');
          case 'flush':
            if (table.snapshot.queued > 0) table.flush();
            return;
          default: return;
        }
      }
      if (command && 'card' in command) {
        if (tableKeys?.onCardKey(command.card)) e.preventDefault();
        return;
      }
      // the bottom of the Escape ladder (polimento §3.2): the selection, then the player focus
      if (e.key === 'Escape' && !hasDismissLayer()) {
        if (batchCount > 0) {
          e.preventDefault();
          clearBatchSelect();
        } else if (onVistaKey?.('Escape')) e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [table, onToggleManual, onToggleTokens, onToggleHelp, onTogglePile, clearBatchSelect, batchCount, onVistaKey, tableKeys]);
}
