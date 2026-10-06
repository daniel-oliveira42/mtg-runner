/**
 * The opening-hand stage (ADR-051's simultaneous mulligan): from the first
 * card dealt until the game proper begins, your hand is fanned out big inside
 * the front-door frame, with keep/mulligan — or, after a mulligan, the cards
 * to put on the bottom — and a strip showing where every seat stands.
 *
 * It owns the mulligan/bottom decisions outright: usePrompt.tsx renders
 * nothing for those kinds. The fanned cards carry no `layoutId` on purpose —
 * the same physical card is in the board's hand underneath with
 * `card-${cardId}`, and two owners of one layoutId would fight over it.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { getRuleset, isFullDecision, type Choice, type GameEvent, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Pending } from '../game/animationQueue';
import { artOf } from '../game/setup';
import type { InspectedCard } from './Board';
import { Frame } from './frontdoor/Frame';
import { seatPlate } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';
import { seatStatuses, statusLabel } from './pregameStatus';
import { usePromptMulligan, usePromptPrimary } from './promptShortcuts';

export function OpeningHand({
  view,
  youSeat,
  pending,
  log,
  decide,
  onHoverCard,
}: {
  view: PlayerView;
  youSeat: Seat;
  /** the gated (drained) pending */
  pending: Pending;
  log: readonly GameEvent[];
  decide: (decisionId: number, choice: Choice) => void;
  onHoverCard: (info: InspectedCard) => void;
}) {
  const fx = useFx();
  const still = fx.level === 'off';

  const mine =
    pending && isFullDecision(pending) && pending.seat === youSeat && (pending.kind === 'mulligan' || pending.kind === 'bottom')
      ? pending
      : null;

  // a new decision id is a new question — nothing picked for the last one survives
  const [picked, setPicked] = useState<Set<ObjectId>>(new Set());
  const [pickedFor, setPickedFor] = useState<number | null>(null);
  if (mine && mine.id !== pickedFor) {
    setPickedFor(mine.id);
    setPicked(new Set());
  }

  const bottom = mine?.kind === 'bottom' ? mine : null;
  const mull = mine?.kind === 'mulligan' ? mine : null;

  const keep = mull ? () => decide(mull.id, { kind: 'mulligan', keep: true }) : null;
  const redraw = mull?.canMulligan ? () => decide(mull.id, { kind: 'mulligan', keep: false }) : null;
  const confirmBottom = bottom ? () => decide(bottom.id, { kind: 'bottom', objectIds: [...picked] }) : null;
  usePromptPrimary(keep ?? confirmBottom, bottom ? picked.size === bottom.count : true);
  usePromptMulligan(redraw);

  const toggle = (objectId: ObjectId) => {
    if (!bottom || !bottom.candidates.includes(objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) {
      if (next.size >= bottom.count) return; // enough already — deselect one first
      next.add(objectId);
    }
    setPicked(next);
  };

  const hand = (view.zones[youSeat]?.hand ?? []).filter((c): c is ObjectView => !('hidden' in c));
  const statuses = seatStatuses(view, log);
  const myState = statuses.find((s) => s.seat === youSeat)?.state;
  const myMulligans = mull?.mulligans ?? statuses.find((s) => s.seat === youSeat)?.mulligans ?? 0;

  const free = getRuleset(view.format).freeMulligans;
  const keepBottom = mull ? Math.max(0, mull.mulligans - free) : 0;
  const nextBottom = mull ? Math.max(0, mull.mulligans + 1 - free) : 0;

  const title = mull
    ? mull.mulligans === 0
      ? 'Sua mão de abertura'
      : 'Mão nova'
    : bottom
      ? `${bottom.count} para o fundo`
      : myState === 'kept'
        ? 'Aguardando a mesa…'
        : 'Distribuindo as mãos…';
  const cards = (k: number) => `${k} carta${k > 1 ? 's' : ''}`;
  const keepCost = mull && mull.mulligans > 0 ? (keepBottom === 0 ? 'ficar com ela não custa carta' : `ficar com ela: ${cards(keepBottom)} no fundo`) : '';
  const redrawCost = !mull?.canMulligan
    ? 'limite de mulligans — só dá para manter'
    : nextBottom === 0
      ? 'o primeiro mulligan é grátis: mão nova sem pôr carta no fundo'
      : `outro mulligan: mão nova e ${cards(nextBottom)} no fundo`;
  const subtitle = mull
    ? [keepCost, redrawCost].filter(Boolean).join(' · ')
    : bottom
      ? `clique nas cartas que vão para o fundo do grimório — ${picked.size}/${bottom.count}`
      : myState === 'kept'
        ? 'sua mão está guardada — o jogo começa quando todo mundo decidir'
        : 'embaralhando e comprando';

  const n = hand.length;
  const spread = n > 1 ? Math.min(5, 34 / (n - 1)) : 0;

  return (
    <div className="opening">
      <Frame title={title} subtitle={subtitle} width="wide" className="opening__frame">
        {myMulligans > 0 && (
          <div className="opening__pips" aria-label={`${myMulligans} mulligan${myMulligans > 1 ? 's' : ''}`}>
            {Array.from({ length: myMulligans }, (_, i) => (
              <span key={i} className="opening__pip" />
            ))}
            <span>mulligan {myMulligans}x</span>
          </div>
        )}
        <div className={`opening__fan${bottom ? ' is-choosing' : ''}${mine ? '' : ' is-idle'}`} style={{ ['--n' as string]: n }}>
          <AnimatePresence initial={!still}>
            {hand.map((card, i) => {
              const offset = i - (n - 1) / 2;
              const isPicked = picked.has(card.objectId);
              const choosable = !!bottom && bottom.candidates.includes(card.objectId);
              const art = artOf(card.oracleId, card.faceIndex, card.printId);
              const restY = Math.abs(offset) ** 2 * 2.2 + (isPicked ? 34 : 0);
              return (
                <motion.button
                  type="button"
                  key={card.objectId}
                  className={['opening__card', isPicked ? 'is-picked' : '', choosable ? 'is-choosable' : ''].filter(Boolean).join(' ')}
                  style={{ zIndex: i + 1 }}
                  aria-disabled={!choosable}
                  tabIndex={choosable ? 0 : -1}
                  aria-pressed={choosable ? isPicked : undefined}
                  aria-label={card.name}
                  data-zoom
                  onClick={() => toggle(card.objectId)}
                  onMouseEnter={() => onHoverCard({ card, def: view.defs[card.oracleId], art })}
                  initial={still ? false : { opacity: 0, y: -140, rotate: 0, scale: 0.8 }}
                  animate={{ opacity: 1, y: restY, rotate: offset * spread, scale: 1 }}
                  exit={still ? { opacity: 0 } : { opacity: 0, y: 160, scale: 0.85, transition: { duration: fx.dur(0.3) } }}
                  whileHover={still ? undefined : { y: restY - 26, scale: 1.06, zIndex: 50 }}
                  transition={{ duration: fx.dur(0.42), delay: still ? 0 : i * 0.05, ease: [0.2, 0.8, 0.2, 1] }}
                >
                  {art ? <img src={art} alt={card.name} draggable={false} /> : <span className="opening__card-name">{card.name}</span>}
                  {isPicked && <span className="opening__ribbon">fundo</span>}
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>

        <p className="opening__hint">
          segure <kbd>Alt</kbd> sobre uma carta para ampliar
        </p>

        <div className="opening__actions">
          {mull && (
            <>
              <button type="button" className="btn-hero" onClick={keep!}>
                Ficar com a mão <kbd>Enter</kbd>
              </button>
              {redraw && (
                <button type="button" className="btn-ghost opening__mulligan" onClick={redraw}>
                  Mulligan <kbd>M</kbd>
                </button>
              )}
            </>
          )}
          {bottom && (
            <button type="button" className="btn-hero" disabled={picked.size !== bottom.count} onClick={confirmBottom!}>
              Confirmar <kbd>Enter</kbd>
            </button>
          )}
        </div>

        <ul className="opening__seats" aria-label="a mesa">
          {statuses.map((s) => {
            const plate = seatPlate(view, s.seat);
            return (
              <li
                key={s.seat}
                data-hue={s.seat}
                className={['opening__seat', `is-${s.state}`, s.seat === youSeat ? 'is-you' : ''].filter(Boolean).join(' ')}
              >
                <span className="opening__seat-art" style={plate.art ? { backgroundImage: `url("${plate.art}")` } : undefined} />
                <span className="opening__seat-text">
                  <b>{plate.name}</b>
                  <span>{statusLabel(s)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </Frame>
    </div>
  );
}
