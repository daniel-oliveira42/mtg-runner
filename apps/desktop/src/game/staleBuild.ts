/**
 * A tab opened before a Pages deploy still asks for the old build's hashed
 * files (the table's worker, the 3D die), and Pages serves only the current
 * deploy's. Reloading picks up the new build; the seat comes back on its own
 * from the token in localStorage. Once a minute at most, so a file that is
 * broken in the new build too shows its error instead of reloading forever.
 */
const KEY = 'mtg-runner.staleBuildReloadAt';
export const STALE_RELOAD_WINDOW_MS = 60_000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Reloads unless it already did in the last minute; returns whether it did. */
export function reloadForNewBuild(store: Store | null, now: number, reload: () => void): boolean {
  let last = 0;
  try {
    last = Number(store?.getItem(KEY)) || 0;
  } catch {
    /* storage blocked: reload anyway, the guard is only against loops */
  }
  if (last > 0 && now - last < STALE_RELOAD_WINDOW_MS) return false;
  try {
    store?.setItem(KEY, String(now));
  } catch {
    /* private mode */
  }
  reload();
  return true;
}

export function sessionStore(): Store | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
