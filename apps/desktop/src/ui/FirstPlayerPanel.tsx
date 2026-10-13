import { tr } from '../i18n';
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
import { D20Svg } from './dice/D20Svg';
import { Die3D, preloadDice } from './dice/Die3D';

const SHUFFLE_S = 1.2;
const SHUFFLE_TICK_MS = 110;
/** Another seat's d20 tumbling on its plate, in seconds at speed 1 — inside its `startingRollMade` hold. */
export const PLATE_TUMBLE_S = 1.0;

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
  rollingSeat,
  onRoll,
}: {
  view: PlayerView;
  youSeat: Seat;
  firstPlayer: FirstPlayerState;
  /** the gated (drained) pending — only non-null once the board has settled enough to click "Rolar" */
  pending: Pending;
  /** the seat whose `startingRollMade` is on screen right now — that roll is the one to animate */
  rollingSeat: Seat | null;
  onRoll: () => void;
}) {
  const fx = useFx();
  const still = fx.level === 'off';
  const mySeat = ownStartingRollSeat(pending, youSeat);
  const rolls = new Map(firstPlayer.rolls.filter((r) => r.round === firstPlayer.round).map((r) => [r.seat, r.result]));
  const seats = view.players.map((p) => p.seat);

  useEffect(() => {
    if (firstPlayer.rule === 'd20' && !still) void preloadDice().catch(() => undefined);
  }, [firstPlayer.rule, still]);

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
  const chosenName = chosen !== null ? (view.players[chosen]?.name ?? tr("assento {0}", [chosen])) : null;

  const title =
    chosen !== null ? (
      <span data-hue={chosen} className="firstplayer__winner">
        {chosenName}{tr("começa!")}</span>
    ) : firstPlayer.rule === 'random' ? (
      tr("Sorteando quem começa…")
    ) : firstPlayer.round > 1 ? (
      tr("Empate! Rolando de novo…")
    ) : (
      tr("Quem começa?")
    );
  const subtitle =
    chosen !== null
      ? tr("o turno passa no sentido horário")
      : firstPlayer.rule === 'random'
        ? tr("o app sorteia um assento")
        : tr("cada um rola um d20 — o maior começa");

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
                    (chosen === null || isChosen) && <D20Svg value={isChosen ? '1º' : null} hot={isChosen || isLit} />
                  ) : canRoll ? (
                    <button type="button" className="btn-hero firstplayer__roll" onClick={onRoll}>{tr("Rolar d20")}</button>
                  ) : (
                    <Die3D
                      sides={20}
                      // your own roll plays on the centre stage (DieStage); your plate waits for it to land
                      value={seat === youSeat && rollingSeat === youSeat ? null : (result ?? null)}
                      tumble={seat === rollingSeat && seat !== youSeat ? { durationMs: fx.dur(PLATE_TUMBLE_S) * 1000, settle: 0.55 } : undefined}
                      hot={isChosen}
                    />
                  )}
                </div>
                <span className="firstplayer__label">
                  <b>{plate.name}</b>
                  <span>{out && chosen === null ? tr("fora do desempate") : canRoll ? tr("sua vez de rolar") : rolling ? tr("rolando…") : (plate.commander ?? '')}</span>
                </span>
              </motion.div>
            );
          })}
        </div>
        {chosen !== null && (
          <motion.ol
            className="firstplayer__order"
            aria-label={tr("ordem dos turnos")}
            initial={still ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: fx.dur(0.35), delay: still ? 0 : fx.dur(0.3) }}
          >
            {seatOrderFrom(seats, chosen).map((seat, i) => (
              <li key={seat} data-hue={seat} className="firstplayer__step">
                {i > 0 && <Icon icon={ChevronRight} size={14} />}
                <span className="firstplayer__chip">
                  <em>{i + 1}º</em> {view.players[seat as Seat]?.name ?? tr("assento {0}", [seat])}
                </span>
              </li>
            ))}
          </motion.ol>
        )}
      </Frame>
    </div>
  );
}

function seatOrderFrom(seats: Seat[], start: Seat): Seat[] {
  const i = seats.indexOf(start);
  return [...seats.slice(i), ...seats.slice(0, i)];
}
