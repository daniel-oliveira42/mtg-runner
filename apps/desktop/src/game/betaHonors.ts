import { useEffect, useSyncExternalStore } from 'react';
import { BETA_TRIBUTES, type BetaHonorsData } from '../../../../shared/betaHonors';
import { useAccessIdentity } from './accessIdentity';
import { edgeHttpBase } from './edgeBase';
import { playerNickname } from './playerProfile';
import { getSettings, subscribeSettings } from './settings';

interface BetaState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: BetaHonorsData;
}

const listeners = new Set<() => void>();
let state: BetaState = {
  status: 'idle',
  data: { members: BETA_TRIBUTES.map(member => ({ ...member, days: 0 })), selfId: null, open: true },
};
let pending: { name: string | undefined; promise: Promise<void> } | null = null;

function publish(next: BetaState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useBetaHonors() {
  return useSyncExternalStore(subscribe, () => state);
}

export async function fetchBetaHonors(name?: string): Promise<void> {
  if (pending) {
    const running = pending;
    await running.promise;
    // A read must not swallow a visit, nor an older name swallow a profile edit.
    if (name !== undefined && name !== running.name) return fetchBetaHonors(name);
    return;
  }
  const promise = (async () => {
    publish({ ...state, status: 'loading' });
    try {
      const visit = name !== undefined;
      const response = await fetch(`${edgeHttpBase()}/beta-honors${visit ? '/visit' : ''}`, {
        method: visit ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        ...(visit ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) } : {}),
      });
      if (!response.ok) throw new Error('beta honors unavailable');
      const data = await response.json() as BetaHonorsData;
      if (!Array.isArray(data.members) || typeof data.open !== 'boolean') throw new Error('invalid beta honors');
      publish({ status: 'ready', data });
    } catch {
      // Recognition never blocks entering a game; retain the known founders on failure.
      publish({ ...state, status: 'error' });
    }
  })().finally(() => { pending = null; });
  pending = { name, promise };
  await promise;
}

/** Once per foreground calendar day, including returning to a long-lived tab. The server deduplicates. */
export function useBetaPresence() {
  const identity = useAccessIdentity();
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const name = playerNickname(settings.nickname, identity);
  useEffect(() => {
    if (!identity) return;
    let recorded = '';
    let retryAfter = 0;
    let cancelled = false;
    const visit = () => {
      if (document.visibilityState === 'hidden' || cancelled) return;
      const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bahia' }).format(Date.now());
      if (recorded === day || Date.now() < retryAfter) return;
      retryAfter = Date.now() + 30_000;
      void fetchBetaHonors(name).then(() => {
        if (!cancelled && state.status === 'ready' && (state.data.selfId || !state.data.open)) recorded = day;
      });
    };
    visit();
    document.addEventListener('visibilitychange', visit);
    document.addEventListener('pointerdown', visit, { passive: true, capture: true });
    document.addEventListener('keydown', visit, { capture: true });
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', visit);
      document.removeEventListener('pointerdown', visit, { capture: true });
      document.removeEventListener('keydown', visit, { capture: true });
    };
  }, [identity, name]);
}
