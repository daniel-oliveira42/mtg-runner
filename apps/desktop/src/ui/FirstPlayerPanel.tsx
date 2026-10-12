/**
 * ADR-051: the "quem começa?" moment before the very first mulligan hand is
 * even dealt. Driven only by `view.firstPlayer`/`view.waiting` — the same
 * component works solo and online, since the online room can create the game
 * (and settle a 'random' pick) before any client ever connects.
 *
 * Table.tsx mounts this while `view.firstPlayer` exists and nobody has been
 * dealt a hand yet; it unmounts itself once dealing starts, handing off to
 * OpeningHand.tsx.
 *
 * Every seat is a plate in its own hue with its commander's art behind a d20
 * that shows the roll. A 'random' pick is already settled when this mounts —
 * the highlight walking around the plates before landing is pure theatre.
 */
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { ChevronRight, Crown } from 'lucide-react';
import { isFullDecision, type FirstPlayerState, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Pending } from '../game/animationQueue';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';
import { seatPlate } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';

const SHUFFLE_S = 1.2;
const SHUFFLE_TICK_MS = 110;

/**
 * Seat that may click "Rolar d20". After you roll (or when you're out of a
 * tie), `project` still surfaces another seat's startingRoll as a summary —
 * that must not light their plate as if it were yours.
 */
export function ownStartingRollSeat(pending: Pending, viewer: Seat): Seat | null {
  if (pending && isFullDecision(pending) && pending.kind === 'startingRoll' && pending.seat === viewer) {
    return pending.seat;
  }
  return null;
}

export function FirstPlayerPanel({
  view,
  youSeat,
  firstPlayer,
  pending,
  onRoll,
}: {
  view: PlayerView;
  youSeat: Seat;
  firstPlayer: FirstPlayerState;
  /** the gated (drained) pending — only non-null once the board has settled enough to click "Rolar" */
  pending: Pending;
  onRoll: () => void;
}) {
  const fx = useFx();
  const still = fx.level === 'off';
  const mySeat = ownStartingRollSeat(pending, youSeat);
  const rolls = new Map(firstPlayer.rolls.filter((r) => r.round === firstPlayer.round).map((r) => [r.seat, r.result]));
  const seats = view.players.map((p) => p.seat);

  // 'random': walk the highlight around the table for a beat, then land on the pick
  const [shuffling, setShuffling] = useState(firstPlayer.rule === 'random' && !still);
  const [lit, setLit] = useState(0);
  useEffect(() => {
    if (!shuffling) return;
    const tick = setInterval(() => setLit((i) => i + 1), SHUFFLE_TICK_MS);
    const stop = setTimeout(() => setShuffling(false), fx.dur(SHUFFLE_S) * 1000);
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shuffling]);

  const chosen = shuffling ? null : firstPlayer.chosen;
  const chosenName = chosen !== null ? (view.players[chosen]?.name ?? `assento ${chosen}`) : null;

  const title =
    chosen !== null ? (
      <span data-hue={chosen} className="firstplayer__winner">
        {chosenName} começa!
      </span>
    ) : firstPlayer.rule === 'random' ? (
      'Sorteando quem começa…'
    ) : firstPlayer.round > 1 ? (
      'Empate! Rolando de novo…'
    ) : (
      'Quem começa?'
    );
  const subtitle =
    chosen !== null
      ? 'o turno passa no sentido horário'
      : firstPlayer.rule === 'random'
        ? 'o app sorteia um assento'
        : 'cada um rola um d20 — o maior começa';

  return (
    <div className="firstplayer" role="status" aria-live="polite">
      <Frame title={title} subtitle={subtitle} width="wide" className="firstplayer__frame">
        <div className={`firstplayer__seats firstplayer__seats--${seats.length}`}>
          {seats.map((seat, i) => {
            const plate = seatPlate(view, seat);
            const result = rolls.get(seat);
            const out = !!view.players[seat]?.lost || (chosen === null && !firstPlayer.contenders.includes(seat));
            const isChosen = chosen === seat;
            const isLit = shuffling && lit % seats.length === i;
            const canRoll = firstPlayer.rule === 'd20' && result === undefined && seat === mySeat;
            const rolling = firstPlayer.rule === 'd20' && result === undefined && !out && view.waiting.includes(seat);
            return (
              <motion.div
                key={seat}
                data-hue={seat}
                className={[
                  'firstplayer__seat',
                  isChosen ? 'is-chosen' : '',
                  chosen !== null && !isChosen ? 'is-passed' : '',
                  out ? 'is-out' : '',
                  isLit ? 'is-lit' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                initial={still ? false : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: isChosen && !still ? -6 : 0, scale: isChosen && !still ? 1.04 : 1 }}
                transition={{ duration: fx.dur(0.4), delay: still ? 0 : i * 0.06, ease: [0.2, 0.8, 0.2, 1] }}
              >
                <span className="firstplayer__art" style={plate.art ? { backgroundImage: `url("${plate.art}")` } : undefined} />
                {isChosen && (
                  <motion.span
                    className="firstplayer__crown"
                    initial={still ? false : { y: -14, opacity: 0, scale: 0.6 }}
                    animate={{ y: 0, opacity: 1, scale: 1 }}
                    transition={{ duration: fx.dur(0.45), ease: [0.2, 0.9, 0.3, 1.3] }}
                  >
                    <Icon icon={Crown} size={22} />
                  </motion.span>
                )}
                <div className="firstplayer__die-slot">
                  {firstPlayer.rule === 'random' ? (
                    (chosen === null || isChosen) && <D20 value={isChosen ? '1º' : null} hot={isChosen || isLit} />
                  ) : canRoll ? (
                    <button type="button" className="btn-hero firstplayer__roll" onClick={onRoll}>
                      Rolar d20
                    </button>
                  ) : (
                    <D20 value={result ?? null} hot={isChosen} rolling={rolling && !still} key={result ?? 'idle'} still={still} />
                  )}
                </div>
                <span className="firstplayer__label">
                  <b>{plate.name}</b>
                  <span>{out && chosen === null ? 'fora do desempate' : canRoll ? 'sua vez de rolar' : rolling ? 'rolando…' : (plate.commander ?? '')}</span>
                </span>
              </motion.div>
            );
          })}
        </div>
        {chosen !== null && (
          <motion.ol
            className="firstplayer__order"
            aria-label="ordem dos turnos"
            initial={still ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: fx.dur(0.35), delay: still ? 0 : fx.dur(0.3) }}
          >
            {seatOrderFrom(seats, chosen).map((seat, i) => (
              <li key={seat} data-hue={seat} className="firstplayer__step">
                {i > 0 && <Icon icon={ChevronRight} size={14} />}
                <span className="firstplayer__chip">
                  <em>{i + 1}º</em> {view.players[seat as Seat]?.name ?? `assento ${seat}`}
                </span>
              </li>
            ))}
          </motion.ol>
        )}
      </Frame>
    </div>
  );
}

/**
 * A d20 seen face-on: the hexagonal silhouette with the front triangle and its
 * facets. `rolling` spins it (waiting for that seat's roll); a fresh `value`
 * pops in, since the caller keys the die by its result.
 */
function D20({
  value,
  hot = false,
  rolling = false,
  still = false,
}: {
  value: number | string | null;
  hot?: boolean;
  rolling?: boolean;
  still?: boolean;
}) {
  return (
    <motion.span
      className={['d20', hot ? 'is-hot' : '', rolling ? 'is-rolling' : '', value === null ? 'is-blank' : ''].filter(Boolean).join(' ')}
      initial={still || value === null ? false : { scale: 0.4, rotate: -40, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={{ duration: 0.45, ease: [0.2, 0.9, 0.3, 1.3] }}
    >
      <svg viewBox="0 0 100 100" aria-hidden>
        <polygon className="d20__body" points="50,4 90,27 90,73 50,96 10,73 10,27" />
        <polygon className="d20__face" points="50,24 77,68 23,68" />
        <path
          className="d20__facet"
          d="M50,24 L50,4 M50,24 L10,27 M50,24 L90,27 M77,68 L90,27 M77,68 L90,73 M77,68 L50,96 M23,68 L10,27 M23,68 L10,73 M23,68 L50,96"
        />
      </svg>
      <span className="d20__value">{value ?? '?'}</span>
    </motion.span>
  );
}

function seatOrderFrom(seats: Seat[], start: Seat): Seat[] {
  const i = seats.indexOf(start);
  return [...seats.slice(i), ...seats.slice(0, i)];
}
