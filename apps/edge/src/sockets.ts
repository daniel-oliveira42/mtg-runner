/**
 * Seat-socket bookkeeping for the `Room` Durable Object (I4, ADR-048), split out
 * so it's unit-testable without a DO: `room.ts` has zero test coverage (hibernation
 * WebSockets can't be faked cheaply), but everything here is a pure function over
 * a list of sockets and their attachments.
 */
import type { Seat } from '@mtg-runner/engine';

export type SeatAttachment =
  | { kind: 'lobby'; seat: Seat }
  | { kind: 'game'; seat: Seat };

export interface AttachedSocket {
  deserializeAttachment(): unknown;
}

export function readAttachment(ws: AttachedSocket): SeatAttachment | null {
  const att = ws.deserializeAttachment() as SeatAttachment | { seat: Seat } | null;
  if (!att || typeof att.seat !== 'number') return null;
  if ('kind' in att && (att.kind === 'lobby' || att.kind === 'game')) return att;
  // Legacy game sockets from before `kind` was stored
  return { kind: 'game', seat: att.seat };
}

/** All game-kind sockets currently attached to `seat` (may be more than one mid-displacement). */
export function gameSocketsFor<T extends AttachedSocket>(all: readonly T[], seat: Seat): T[] {
  return all.filter((ws) => {
    const att = readAttachment(ws);
    return att?.kind === 'game' && att.seat === seat;
  });
}

export function lobbySocketsFor<T extends AttachedSocket>(all: readonly T[], seat: Seat): T[] {
  return all.filter((ws) => {
    const att = readAttachment(ws);
    return att?.kind === 'lobby' && att.seat === seat;
  });
}

/**
 * Does some socket OTHER than `self` still hold `seat` of the given kind?
 * `ctx.getWebSockets()` still lists a socket that's in the middle of closing, so
 * identity exclusion is required, not defensive: a plain "does seat have a socket"
 * check would always see `self` and never be false from inside its own close handler.
 */
export function otherHoldsSeat<T extends AttachedSocket>(
  all: readonly T[],
  seat: Seat,
  self: T,
  kind: 'game' | 'lobby' = 'game',
): boolean {
  return all.some((ws) => {
    if (ws === self) return false;
    const att = readAttachment(ws);
    return att?.kind === kind && att.seat === seat;
  });
}
