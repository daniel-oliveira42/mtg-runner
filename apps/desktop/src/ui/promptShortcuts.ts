/**
 * Shared registration for prompt primary actions so keyboard shortcuts
 * (Enter / M) can invoke the same handlers as the on-screen buttons without
 * querying the DOM.
 */
import { useEffect } from 'react';

type Fn = () => void;

let primary: Fn | null = null;
let mulligan: Fn | null = null;

export function runPromptPrimary(): boolean {
  if (!primary) return false;
  primary();
  return true;
}

export function runPromptMulligan(): boolean {
  if (!mulligan) return false;
  mulligan();
  return true;
}

/** Registers the current prompt's primary Confirm/Feito/keep-hand action. */
export function usePromptPrimary(action: Fn | null, ready = true): void {
  useEffect(() => {
    if (!action || !ready) return;
    primary = action;
    return () => {
      if (primary === action) primary = null;
    };
  }, [action, ready]);
}

/** Registers the mulligan (don't keep) action while that decision is open. */
export function usePromptMulligan(action: Fn | null): void {
  useEffect(() => {
    if (!action) return;
    mulligan = action;
    return () => {
      if (mulligan === action) mulligan = null;
    };
  }, [action]);
}
