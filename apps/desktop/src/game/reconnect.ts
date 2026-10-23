import { tr } from '../i18n';
/**
 * Pure decisions for networkRelay.ts's auto-reconnect (I4, ADR-050): how long to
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
 * connection (4409, room.ts), the room went back to its waiting room (4410,
 * "Próxima partida"), the room expired (1001 'room expired', the
 * DO's TTL alarm), or a protocol-level rejection (4000-4003 — invalid
 * seat/token/JSON). Anything else (deploy, network blip) is worth retrying.
 */
export function isTerminalClose(code: number, reason: string): boolean {
  if (code === 4409 || reason === 'replaced') return true;
  if (code === 4410) return true;
  if (code === 1001 && reason === 'room expired') return true;
  if (code >= 4000 && code <= 4003) return true;
  return false;
}

/**
 * Turns a close reason into copy a non-technical player can read. `replaced`,
 * `room expired`, `save failed` and `room unavailable` are raw protocol tokens (room.ts/ADR-050), never meant
 * for the player's eyes; an empty reason means the client only has the raw
 * WebSocket close `code`, which is even less meaningful to show.
 */
export function reasonCopy(reason: string): string {
  if (reason === 'replaced') return tr("outra aba ou dispositivo assumiu este assento");
  if (reason === 'room expired') return tr("a sala expirou");
  if (reason === 'next game') return tr("a mesa voltou para a sala de espera");
  if (reason === 'save failed') return tr("a sala não conseguiu salvar a última jogada e voltou à anterior");
  if (reason === 'room unavailable') return tr("a sala não carregou; tente de novo daqui a pouco");
  if (reason) return reason;
  return tr("a conexão caiu");
}
