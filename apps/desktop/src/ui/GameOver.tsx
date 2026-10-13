import { tr } from '../i18n';
/**
 * The end of the game, in the front door's language: the winner's commander
 * art behind a gold frame, "Vitória"/"Derrota"/"Empate" from your seat's point
 * of view, and every seat's fate in finishing order — the turn it fell on and
 * to what (gameSummary.ts). From here: play again (same decks, new hands), look at
 * the final board, or leave.
 */
import { motion } from 'motion/react';
import { Crown, RotateCcw, LogOut, Eye } from 'lucide-react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';
import type { SeatPlate } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';
import { gameOverSummary, reasonLabel, type Fall } from '../game/gameSummary';

const TITLE = { get win() { return tr("Vitória"); }, get loss() { return tr("Derrota"); }, get draw() { return tr("Empate"); } } as const;

export function GameOver({
  view,
  falls,
  youSeat,
  plateOf,
  onRestart,
  onLeave,
  onDismiss,
}: {
  view: PlayerView;
  falls: readonly Fall[];
  youSeat: Seat;
  plateOf: (seat: Seat) => SeatPlate;
  onRestart?: () => void;
  onLeave?: () => void;
  onDismiss: () => void;
}) {
  const fx = useFx();
  const still = fx.level === 'off';
  const s = gameOverSummary(view, falls, youSeat);
  const winner = s.winner !== null ? plateOf(s.winner) : null;
  const stageArt = winner?.art ?? plateOf(youSeat).art;

  const subtitle = winner
    ? `${s.winner === youSeat ? tr("Você venceu") : tr("{0} venceu", [winner.name])}${s.endedOnTurn > 0 ? tr(" no turno {0}", [s.endedOnTurn]) : ''}`
    : tr("ninguém leva a mesa{0}", [s.endedOnTurn > 0 ? tr(" · turno {0}", [s.endedOnTurn]) : '']);

  return (
    <div className={`gameover gameover--${s.outcome}`} data-fx={fx.level} data-hue={s.winner ?? undefined} role="dialog" aria-label={TITLE[s.outcome]}>
      {stageArt && (
        <motion.span
          className="gameover__art"
          style={{ backgroundImage: `url("${stageArt}")` }}
          aria-hidden
          initial={still ? false : { opacity: 0, scale: 1.12 }}
          animate={{ opacity: 1, scale: 1.04 }}
          transition={{ duration: fx.dur(1.6), ease: [0.2, 0.8, 0.2, 1] }}
        />
      )}
      <span className="gameover__rays" aria-hidden />
      <Frame width="wide" className="gameover__frame">
        <div className="gameover__crest">
          <motion.span
            className="gameover__crown"
            initial={still ? false : { opacity: 0, y: -30, scale: 0.4, rotate: -20 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            transition={{ duration: fx.dur(0.6), delay: still ? 0 : fx.dur(0.15), ease: [0.2, 0.9, 0.3, 1.3] }}
          >
            <Icon icon={Crown} size={28} />
          </motion.span>
          <motion.h1
            className="gameover__title"
            initial={still ? false : { opacity: 0, scale: 1.4, letterSpacing: '0.3em' }}
            animate={{ opacity: 1, scale: 1, letterSpacing: '0.04em' }}
            transition={{ duration: fx.dur(0.7), delay: still ? 0 : fx.dur(0.25), ease: [0.2, 0.8, 0.2, 1] }}
          >
            {TITLE[s.outcome]}
          </motion.h1>
          <p className="gameover__subtitle">{subtitle}</p>
        </div>

        <ol className="gameover__standings" aria-label={tr("Como a mesa terminou")}>
          {s.standings.map((st, i) => {
            const plate = plateOf(st.seat);
            const fell = st.reason !== undefined || view.players[st.seat]?.lost;
            const fate = fell
              ? [st.eliminatedOnTurn ? tr("caiu no turno {0}", [st.eliminatedOnTurn]) : tr("caiu"), st.reason ? reasonLabel(st.reason) : null].filter(Boolean).join(' · ')
              : st.seat === s.winner
                ? tr("venceu")
                : tr("de pé até o fim");
            return (
              <motion.li
                key={st.seat}
                data-hue={st.seat}
                className={['gameover__seat', st.place === 1 ? 'is-first' : '', st.seat === s.winner ? 'is-winner' : '', st.seat === youSeat ? 'is-you' : '']
                  .filter(Boolean)
                  .join(' ')}
                initial={still ? false : { opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: fx.dur(0.4), delay: still ? 0 : fx.dur(0.55 + i * 0.12), ease: [0.2, 0.8, 0.2, 1] }}
              >
                <span className="gameover__place">{st.place}º</span>
                <span className="gameover__seat-art" style={plate.art ? { backgroundImage: `url("${plate.art}")` } : undefined} />
                <span className="gameover__seat-text">
                  <b>
                    {plate.name}
                    {st.seat === youSeat && plate.name !== tr("Você") && <em>{' '}{tr("(você)")}</em>}
                  </b>
                  <span>
                    {plate.commander ? `${plate.commander} · ` : ''}
                    {fate}
                  </span>
                </span>
                {st.seat === s.winner && <Icon icon={Crown} size={16} />}
              </motion.li>
            );
          })}
        </ol>

        <div className="gameover__actions">
          {onRestart && (
            <button type="button" className="btn-hero" onClick={onRestart}>
              <Icon icon={RotateCcw} size={16} />{tr("Jogar de novo")}</button>
          )}
          <button type="button" className="btn-ghost gameover__ghost" onClick={onDismiss}>
            <Icon icon={Eye} size={15} />{tr("Ver a mesa")}</button>
          {onLeave && (
            <button type="button" className="btn-ghost gameover__ghost" onClick={onLeave}>
              <Icon icon={LogOut} size={15} />{tr("Voltar ao início")}</button>
          )}
        </div>
      </Frame>
    </div>
  );
}
