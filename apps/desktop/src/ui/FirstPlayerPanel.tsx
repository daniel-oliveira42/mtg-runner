/**
 * ADR-051: the "quem começa?" moment before the very first mulligan hand is
 * even dealt. Driven only by `view.firstPlayer`/`view.waiting` — the same
 * component works solo and online, since the online room can create the game
 * (and settle a 'random' pick) before any client ever connects.
 *
 * Table.tsx mounts this while `view.firstPlayer` exists and nobody has been
 * dealt a hand yet; it unmounts itself once dealing starts, handing off to
 * the ordinary mulligan modal.
 */
import type { FirstPlayerState, PlayerView, Seat } from '@mtg-runner/engine';
import type { Pending } from '../game/animationQueue';

export function FirstPlayerPanel({
  view,
  firstPlayer,
  pending,
  onRoll,
}: {
  view: PlayerView;
  firstPlayer: FirstPlayerState;
  /** the gated (drained) pending — only non-null once the board has settled enough to click "Rolar" */
  pending: Pending;
  onRoll: () => void;
}) {
  const mySeat = pending?.kind === 'startingRoll' ? pending.seat : null;
  const rolls = new Map(firstPlayer.rolls.filter((r) => r.round === firstPlayer.round).map((r) => [r.seat, r.result]));
  const seats = view.players.map((p) => p.seat);
  const chosen = firstPlayer.chosen;

  const title =
    chosen !== null
      ? `${view.players[chosen]?.name ?? `assento ${chosen}`} começa!`
      : firstPlayer.rule === 'random'
        ? 'Sorteando quem começa…'
        : firstPlayer.round > 1
          ? 'Empate! Rolando de novo…'
          : 'Quem começa?';

  return (
    <div className="firstplayer" role="status" aria-live="polite">
      <div className="firstplayer__panel">
        <div className="firstplayer__title">{title}</div>
        <div className={`firstplayer__seats firstplayer__seats--${seats.length}`}>
          {seats.map((seat) => {
            const name = view.players[seat]?.name ?? `assento ${seat}`;
            const result = rolls.get(seat);
            const out = view.players[seat]?.lost || (chosen === null && !firstPlayer.contenders.includes(seat));
            const isChosen = chosen === seat;
            return (
              <div
                key={seat}
                className={['firstplayer__seat', isChosen ? 'is-chosen' : '', out ? 'is-out' : ''].filter(Boolean).join(' ')}
              >
                <span className="firstplayer__name">{name}</span>
                {firstPlayer.rule === 'd20' ? (
                  result !== undefined ? (
                    <span className="firstplayer__die">🎲</span>
                  ) : seat === mySeat ? (
                    <button type="button" className="btn--primary firstplayer__roll" onClick={onRoll}>
                      Rolar d20
                    </button>
                  ) : (
                    <span className="firstplayer__waiting">{out ? '—' : view.waiting.includes(seat) ? 'rolando…' : ''}</span>
                  )
                ) : (
                  <span className="firstplayer__die">🎲</span>
                )}
                {result !== undefined && <span className="firstplayer__result">{result}</span>}
                {isChosen && <span className="firstplayer__crown">👑</span>}
              </div>
            );
          })}
        </div>
        {chosen !== null && (
          <div className="firstplayer__order">
            Ordem: {seatOrderFrom(seats, chosen).map((seat) => view.players[seat as Seat]?.name ?? `assento ${seat}`).join(' → ')}
          </div>
        )}
      </div>
    </div>
  );
}

function seatOrderFrom(seats: Seat[], start: Seat): Seat[] {
  const i = seats.indexOf(start);
  return [...seats.slice(i), ...seats.slice(0, i)];
}
