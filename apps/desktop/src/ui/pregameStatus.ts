import { tr } from '../i18n';
/**
 * Where each seat stands in the simultaneous mulligan (ADR-051), for the
 * opening-hand table strip. Everything here is public: who still has a
 * request open (`view.waiting`), hand sizes, and how many mulligans a seat
 * took (the `mulliganDecided` events everyone sees in the log). A seat with
 * no open request that never kept is still being dealt to — the requests only
 * open once every hand is drawn. A log that missed those lines (reconnect,
 * flush) reports zero mulligans and calls an idle seat kept.
 */
import type { GameEvent, PlayerView, Seat } from '@mtg-runner/engine';

export interface SeatStatus {
  seat: Seat;
  state: 'dealing' | 'deciding' | 'kept' | 'out';
  mulligans: number;
  handSize: number;
}

export function seatStatuses(view: PlayerView, log: readonly GameEvent[]): SeatStatus[] {
  const mulligans = new Map<Seat, number>();
  const kept = new Set<Seat>();
  let decided = false;
  for (const e of log) {
    if (e.type !== 'mulliganDecided') continue;
    decided = true;
    mulligans.set(e.seat, e.mulligans);
    if (e.keep) kept.add(e.seat);
  }
  // nobody waiting and nothing decided yet: the deal is still animating
  const dealing = view.waiting.length === 0 && !decided;
  return view.players.map((p) => ({
    seat: p.seat,
    state: p.lost
      ? 'out'
      : view.waiting.includes(p.seat)
        ? 'deciding'
        : kept.has(p.seat) || !dealing
          ? 'kept'
          : 'dealing',
    mulligans: mulligans.get(p.seat) ?? 0,
    handSize: p.handSize,
  }));
}

export function statusLabel(s: SeatStatus): string {
  const taken = s.mulligans > 0 ? `mulligan ${s.mulligans}x` : '';
  if (s.state === 'out') return tr("fora");
  if (s.state === 'dealing') return tr("comprando…");
  if (s.state === 'deciding') return taken ? tr("{0} · decidindo…", [taken]) : tr("decidindo…");
  return taken ? tr("ficou com {0} · {1}", [s.handSize, taken]) : tr("ficou com {0}", [s.handSize]);
}
