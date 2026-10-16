import { tr } from '../i18n';
/**
 * The end-of-game story (ui/GameOver.tsx): who won, and how every other seat fell
 * — on which turn and to what. All of it is public: `view.over`, each seat's
 * `lost` flag and the `playerLost` events everyone sees.
 *
 * The falls are collected as the events go by (`trackFalls`, fed by
 * useTable.ts) rather than read back from the log, which keeps only the latest
 * lines. A seat that is out but never seen falling (a reconnect after it fell)
 * is still listed, just without a turn or a cause, below the falls that were.
 */
import type { GameEvent, PlayerView, Seat } from '@mtg-runner/engine';

export interface Fall {
  seat: Seat;
  turn: number;
  reason: string;
}

/** `falls` plus every `playerLost` in `events`; `turn` is the turn in force before the first event */
export function trackFalls(falls: readonly Fall[], events: readonly GameEvent[], turn: number): readonly Fall[] {
  let out: Fall[] | null = null;
  let current = turn;
  for (const e of events) {
    if (e.type === 'turnBegan') current = e.turn;
    else if (e.type === 'playerLost') {
      // latest wins: a seat brought back by a rewind can fall again
      out = [...(out ?? falls).filter((f) => f.seat !== e.seat), { seat: e.seat, turn: current, reason: e.reason }];
    }
  }
  return out ?? falls;
}

export interface Standing {
  seat: Seat;
  /** 1 = winner; seats that tie (a draw) share a place */
  place: number;
  eliminatedOnTurn?: number;
  reason?: string;
}

export interface GameOverSummary {
  outcome: 'win' | 'loss' | 'draw';
  winner: Seat | null;
  endedOnTurn: number;
  standings: Standing[];
}

const REASON: Record<string, string> = {
  get life() { return tr("vida a zero"); },
  get commanderDamage() { return tr("dano de comandante"); },
  get poison() { return tr("veneno"); },
  get drewFromEmptyLibrary() { return tr("grimório vazio"); },
  get concede() { return tr("concedeu"); },
  get away() { return tr("eliminado pela mesa por ausência"); },
};

export function reasonLabel(reason: string | undefined): string {
  return (reason && REASON[reason]) ?? tr("eliminado");
}

export function gameOverSummary(view: PlayerView, falls: readonly Fall[], youSeat: Seat): GameOverSummary {
  const winner = view.over?.winner ?? null;
  const seen = falls.filter((f) => view.players[f.seat]?.lost);
  const unseen = view.players.filter((p) => p.lost && !falls.some((f) => f.seat === p.seat)).map((p) => p.seat);
  const alive = view.players.filter((p) => !p.lost).map((p) => p.seat);
  const lastTurn = Math.max(-1, ...seen.map((f) => f.turn));

  // the winner; in a draw, everyone still standing — or, when nobody is, the
  // seats that fell on the very last turn
  const top =
    winner !== null ? [winner] : alive.length > 0 ? alive : seen.filter((f) => f.turn === lastTurn).map((f) => f.seat);
  const fallOf = (seat: Seat) => {
    const f = seen.find((x) => x.seat === seat);
    return f ? { eliminatedOnTurn: f.turn, reason: f.reason } : {};
  };

  const standings: Standing[] = top.map((seat) => ({ seat, place: 1, ...fallOf(seat) }));
  // a loop-break winner can be declared over seats that never lost: they tie for second
  const rest = alive.filter((s) => !top.includes(s));
  for (const seat of rest) standings.push({ seat, place: top.length + 1 });
  let place = top.length + rest.length + 1;
  for (const f of [...seen].reverse()) {
    if (top.includes(f.seat)) continue;
    standings.push({ seat: f.seat, place: place++, eliminatedOnTurn: f.turn, reason: f.reason });
  }
  for (const seat of unseen) standings.push({ seat, place: place++ });

  const outcome = winner === null ? 'draw' : winner === youSeat ? 'win' : 'loss';
  return { outcome, winner, endedOnTurn: view.turn.number, standings };
}
