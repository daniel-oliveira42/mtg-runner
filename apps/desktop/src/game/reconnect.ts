/**
 * Pure decisions for networkRelay.ts's auto-reconnect (I4, ADR-048): how long to
 * wait before the next attempt, and whether a close even deserves one. Split out
 * so both are unit-testable without a socket.
 */

export const MAX_ATTEMPTS = 8;

const BASE_MS = 500;
const CAP_MS = 15_000;
const JITTER = 0.2;

/**
 * Exponential backoff (500ms * 2^attempt, capped at 15s) with +-20% jitter so a
 * host restart doesn't get thundered by every seat retrying in lockstep.
 * `attempt` is 0-based (0 = first retry, after the initial close).
 */
export function backoffMs(attempt: number, rnd: () => number = Math.random): number {
  const raw = Math.min(BASE_MS * 2 ** attempt, CAP_MS);
  const jitter = 1 + (rnd() * 2 - 1) * JITTER;
  return Math.round(raw * jitter);
}

/**
 * A close the client should NOT retry: the seat was displaced by another
 * connection (4409, room.ts/hostServer.ts), the room expired (1001 'room
 * expired', the DO's TTL alarm), or a protocol-level rejection (4000-4003 —
 * invalid seat/token/JSON). Anything else (host restart, deploy, network blip)
 * is worth retrying.
 */
export function isTerminalClose(code: number, reason: string): boolean {
  if (code === 4409 || reason === 'replaced') return true;
  if (code === 1001 && reason === 'room expired') return true;
  if (code >= 4000 && code <= 4003) return true;
  return false;
}
