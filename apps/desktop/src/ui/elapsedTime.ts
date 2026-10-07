import type { PlayerView, Seat } from '@mtg-runner/engine';

/** Wall time, rather than interval ticks: background tabs catch up immediately. */
export function formatElapsed(start: number | null, end: number): string {
  const seconds = start === null ? 0 : Math.max(0, Math.floor((end - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const tail = `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return hours > 0 ? `${hours}:${tail}` : tail;
}

export function playerElapsed(timing: NonNullable<PlayerView['timing']>, seat: Seat, now: number) {
  const current = timing.turnSeat === seat && timing.turnStartedAt !== null
    ? Math.max(0, (timing.endedAt ?? now) - timing.turnStartedAt) : 0;
  return { current, total: (timing.playerElapsedMs?.[seat] ?? 0) + current };
}
