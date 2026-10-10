/**
 * The history sheet reads the log one turn at a time: every line between two
 * `turnBegan`s belongs to that turn, and each line is tinted with the seat
 * that acted, when the event names one. Whatever comes before the first
 * `turnBegan` is the pregame (the roll, the mulligans) — or, once the capped
 * log has dropped its start, the tail of a turn whose header is gone.
 */
import type { GameEvent, Seat } from '@mtg-runner/engine';

export interface LogTurn {
  /** 0 = pregame; null = an earlier turn the log no longer reaches */
  turn: number | null;
  active: Seat | null;
  entries: { i: number; event: GameEvent }[];
}

const PREGAME = new Set<GameEvent['type']>(['gameStarted', 'startingRollMade', 'startingRollTied', 'startingPlayerChosen', 'mulliganDecided', 'cardsBottomed']);

export function logTurns(log: readonly GameEvent[]): LogTurn[] {
  const turns: LogTurn[] = [];
  let current: LogTurn | null = null;
  log.forEach((event, i) => {
    if (event.type === 'turnBegan') {
      current = { turn: event.turn, active: event.active, entries: [] };
      turns.push(current);
    } else if (!current) {
      current = { turn: null, active: null, entries: [] };
      turns.push(current);
    }
    current.entries.push({ i, event });
    if (current.turn === null && PREGAME.has(event.type)) current.turn = 0;
  });
  return turns;
}

/** who acted, for the line's colour — null for table-wide events */
export function eventSeat(e: GameEvent): Seat | null {
  switch (e.type) {
    case 'turnBegan':
    case 'stepBegan':
      return e.active;
    case 'cardMoved':
      return e.controller;
    case 'spellResolved':
    case 'unscriptedResolved':
    case 'abilityResolved':
    case 'triggerPushed':
    case 'spellCountered':
    case 'controllerChanged':
      return e.controller;
    case 'gameEnded':
      return e.winner;
    case 'designationChanged':
      return e.seat;
    case 'revealed':
      return e.by;
    case 'marksAdded':
    case 'marksRemoved':
    case 'marksCleared':
      return e.by;
    default:
      return 'seat' in e && typeof e.seat === 'number' ? e.seat : null;
  }
}
