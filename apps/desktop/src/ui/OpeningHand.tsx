import { tr } from '../i18n';
/**
 * The opening-hand stage (ADR-051's simultaneous mulligan): from the first
 * card dealt until the game proper begins, your hand is fanned out big inside
 * the front-door frame, with keep/mulligan — or, after a mulligan, the cards
 * to put on the bottom — and a strip showing where every seat stands. The
 * hovered card's zoom + rules text sits beside the hand, or below on narrow
 * screens. The stage fills the available screen and is fully
 * opaque and owns its own hover: nothing of the board shows or reacts behind it.
 *
 * It owns the mulligan/bottom decisions outright: usePrompt.tsx renders
 * nothing for those kinds. The fanned cards carry no `layoutId` on purpose —
 * the same physical card is in the board's hand underneath with
 * `card-${cardId}`, and two owners of one layoutId would fight over it.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pin, X } from 'lucide-react';
import { getRuleset, isFullDecision, type CardDefinition, type Choice, type GameEvent, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Pending } from '../game/animationQueue';
import { artOf } from '../game/setup';
import { manaSymbols, pipClass, pipGlyph } from './format';
import { Frame } from './frontdoor/Frame';
import { ShuffleLoading } from './frontdoor/ShuffleLoading';
import { Icon } from './Icon';
import { seatPlate } from './frontdoor/seatPlate';
import { useFx } from './frontdoor/useFx';
import { seatStatuses, statusLabel } from './pregameStatus';
import { usePromptMulligan, usePromptPrimary } from './promptShortcuts';
import { artVersion, subscribeArt } from '../game/artRegistry';
import { preparedArt, waitForArt } from '../game/preparedArt';
import { handKey, OpeningPresentation, type OpeningPhase } from './openingPresentation';
import { useShowsScriptSplit } from './playMode';

export function OpeningHand({
  view,
  youSeat,
  pending,
  settled,
  connected,
  error,
  log,
  decide,
}: {
  view: PlayerView;
  youSeat: Seat;
  /** the gated (drained) pending */
  pending: Pending;
  settled: boolean;
  connected: boolean;
  error: string | null;
  log: readonly GameEvent[];
  decide: (decisionId: number, choice: Choice) => void;
}) {
  const fx = useFx();
  const still = fx.level === 'off';
  const reduced = fx.level !== 'full';
  useSyncExternalStore(subscribeArt, artVersion);
  const currentHand = (view.zones[youSeat]?.hand ?? []).filter((c): c is ObjectView => !('hidden' in c));
  const currentKey = handKey(currentHand);
  const [presentation] = useState(() => new OpeningPresentation((cards, signal) =>
    waitForArt(cards.map((c) => artOf(c.oracleId, c.faceIndex, c.printId)).filter((url): url is string => !!url), signal)));
  const displayed = useSyncExternalStore(presentation.subscribe, presentation.getSnapshot);
  useEffect(() => {
    presentation.update(currentHand, settled);
    // The identity of a hand, not unrelated projected objects, drives its lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, currentKey, settled]);
  useEffect(() => () => presentation.dispose(), [presentation]);
  const hand = displayed.hand;
  const ready = displayed.phase === 'ready' && handKey(hand) === currentKey;
  // A ref closes the same-frame gap between a click and the next render/Worker message.
  const submitted = useRef<number | null>(null);
  const [submittedId, setSubmittedId] = useState<number | null>(null);
  useEffect(() => {
    if (connected && !error) return;
    submitted.current = null;
    setSubmittedId(null);
  }, [connected, error]);

  const mine =
    pending && isFullDecision(pending) && pending.seat === youSeat && (pending.kind === 'mulligan' || pending.kind === 'bottom')
      ? pending
      : null;

  // The side panel follows the mouse unless a card is pinned (a click while
  // keep/mulligan is the question — there a click picks nothing). The wheel
  // over the hand scrolls the panel's rules, so reading never means crossing
  // other cards on the way there.
  const [hoveredId, setHoveredId] = useState<ObjectId | null>(null);
  const [pinnedId, setPinnedId] = useState<ObjectId | null>(null);
  const sideSlot = useRef<HTMLDivElement>(null);

  // a new decision id is a new question — nothing picked for the last one survives
  const [picked, setPicked] = useState<Set<ObjectId>>(new Set());
  const [pickedFor, setPickedFor] = useState<number | null>(null);
  if (mine && mine.id !== pickedFor) {
    setPickedFor(mine.id);
    setPicked(new Set());
  }

  const bottom = mine?.kind === 'bottom' ? mine : null;
  const mull = mine?.kind === 'mulligan' ? mine : null;
  const canAct = ready && connected && !!mine && submittedId !== mine.id;
  const submit = (choice: Choice) => {
    if (!canAct || !mine || submitted.current === mine.id) return;
    submitted.current = mine.id;
    setSubmittedId(mine.id);
    decide(mine.id, choice);
  };

  const keep = mull ? () => submit({ kind: 'mulligan', keep: true }) : null;
  const redraw = mull?.canMulligan ? () => submit({ kind: 'mulligan', keep: false }) : null;
  const confirmBottom = bottom ? () => {
    if (picked.size === bottom.count) submit({ kind: 'bottom', objectIds: [...picked] });
  } : null;
  usePromptPrimary(keep ?? confirmBottom, canAct && (!bottom || picked.size === bottom.count));
  usePromptMulligan(canAct ? redraw : null);

  const toggle = (objectId: ObjectId) => {
    if (!ready || (bottom && !canAct)) return;
    if (!bottom) {
      setPinnedId((p) => (p === objectId ? null : objectId));
      return;
    }
    if (!bottom.candidates.includes(objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) {
      if (next.size >= bottom.count) return; // enough already — deselect one first
      next.add(objectId);
    }
    setPicked(next);
  };

  // sticky like the sidebar inspector, but only while that card is still in the hand
  const pinned = !bottom ? hand.find((c) => c.objectId === pinnedId) : undefined;
  const shown = pinned ?? hand.find((c) => c.objectId === hoveredId);
  const statuses = seatStatuses(view, log);
  const myState = statuses.find((s) => s.seat === youSeat)?.state;
  const myMulligans = mull?.mulligans ?? statuses.find((s) => s.seat === youSeat)?.mulligans ?? 0;

  const free = getRuleset(view.format).freeMulligans;
  const keepBottom = mull ? Math.max(0, mull.mulligans - free) : 0;
  const nextBottom = mull ? Math.max(0, mull.mulligans + 1 - free) : 0;

  const title = mull
    ? mull.mulligans === 0
      ? tr("Sua mão de abertura")
      : tr("Mão nova")
    : bottom
      ? tr("{0} para o fundo", [bottom.count])
      : myState === 'kept'
        ? tr("Aguardando a mesa…")
        : tr("Distribuindo as mãos…");
  const cards = (k: number) => tr("{0} carta{1}", [k, k > 1 ? 's' : '']);
  const keepCost = mull && mull.mulligans > 0 ? (keepBottom === 0 ? tr("ficar com ela não custa carta") : tr("ficar com ela: {0} no fundo", [cards(keepBottom)])) : '';
  const redrawCost = !mull?.canMulligan
    ? tr("limite de mulligans — só dá para manter")
    : nextBottom === 0
      ? tr("o primeiro mulligan é grátis: mão nova sem pôr carta no fundo")
      : tr("outro mulligan: mão nova e {0} no fundo", [cards(nextBottom)]);
  const subtitle = mull
    ? [keepCost, redrawCost].filter(Boolean).join(' · ')
    : bottom
      ? tr("clique nas cartas que vão para o fundo do grimório — {0}/{1}", [picked.size, bottom.count])
      : myState === 'kept'
        ? tr("sua mão está guardada — o jogo começa quando todo mundo decidir")
        : tr("embaralhando e comprando");

  const n = hand.length;
  const spread = n > 1 ? Math.min(3, 20 / (n - 1)) : 0;

  return (
    <div className="opening">
      <div className="opening__stage">
        <Frame title={title} subtitle={subtitle} width="wide" className="opening__frame">
            <div className="opening__pips" style={{ visibility: myMulligans > 0 ? 'visible' : 'hidden' }} aria-hidden={myMulligans === 0} aria-label={`${myMulligans} mulligan${myMulligans > 1 ? 's' : ''}`}>
              {Array.from({ length: myMulligans }, (_, i) => (
                <span key={i} className="opening__pip" />
              ))}
              <span>mulligan {myMulligans}x</span>
            </div>
          <div
            className={`opening__fan${bottom ? ' is-choosing' : ''}${mine ? '' : ' is-idle'}`}
            data-phase={displayed.phase}
            aria-busy={!ready}
            onWheel={(e) => {
              // the newest panel: while cards cross-fade the leaving one is still in the DOM
              const bodies = sideSlot.current?.querySelectorAll<HTMLElement>('.opening__detail-body');
              bodies?.[bodies.length - 1]?.scrollBy({ top: e.deltaY });
            }}
          >
            {displayed.phase === 'preparing' && (
              <div className="opening__loading">
                <ShuffleLoading />
              </div>
            )}
            <AnimatePresence onExitComplete={presentation.exitComplete}>
              {displayed.phase !== 'exiting' && hand.length > 0 && (
              <motion.div
                className="opening__batch"
                key={handKey(hand)}
                initial="arriving"
                animate="present"
                exit="leaving"
              >
              {hand.map((card, i) => {
                const offset = i - (n - 1) / 2;
                const isPicked = picked.has(card.objectId);
                const isPinned = card.objectId === pinned?.objectId;
                const choosable = !!bottom && bottom.candidates.includes(card.objectId);
                const art = artOf(card.oracleId, card.faceIndex, card.printId);
                const restY = Math.abs(offset) ** 2 * 1.5 + (isPicked ? 26 : 0) - (isPinned ? 12 : 0);
                return (
                  <motion.div
                    key={card.objectId}
                    className="opening__slot"
                    style={{ left: `calc(50% + var(--card-w) * ${offset} * var(--card-step))`, zIndex: i + 1 }}
                    variants={{
                      arriving: { opacity: still ? 1 : 0, y: reduced ? 0 : -140, scale: reduced ? 1 : 0.8 },
                      present: { opacity: 1, y: 0, scale: 1, transition: { duration: still ? 0 : fx.dur(reduced ? 0.16 : 0.42), delay: reduced ? 0 : fx.dur(i * 0.05), ease: [0.2, 0.8, 0.2, 1] } },
                      leaving: { opacity: 0, y: reduced ? 0 : 160, scale: reduced ? 1 : 0.85, transition: { duration: still ? 0 : fx.dur(reduced ? 0.12 : 0.3), delay: 0 } },
                    }}
                    onAnimationComplete={(definition) => {
                      if (definition === 'present' && i === n - 1) presentation.enterComplete(displayed.generation);
                    }}
                  >
                  <motion.button
                    type="button"
                    className={['opening__card', isPicked ? 'is-picked' : '', isPinned ? 'is-pinned' : '', choosable ? 'is-choosable' : '']
                      .filter(Boolean)
                      .join(' ')}
                    aria-disabled={!ready || (!choosable && !!bottom)}
                    tabIndex={ready && (choosable || !bottom) ? 0 : -1}
                    aria-pressed={choosable ? isPicked : !bottom ? isPinned : undefined}
                    title={bottom ? undefined : isPinned ? tr("clique para soltar") : tr("clique para fixar o texto ao lado")}
                    aria-label={card.name}
                    onClick={() => toggle(card.objectId)}
                    onMouseEnter={() => { if (ready) setHoveredId(card.objectId); }}
                    onFocus={() => { if (ready) setHoveredId(card.objectId); }}
                    initial={false}
                    animate={{ y: restY, rotate: offset * spread, scale: 1 }}
                    whileHover={!ready || reduced ? undefined : { y: restY - 18, scale: 1.04 }}
                    transition={{ duration: still ? 0 : fx.dur(0.16), delay: 0, ease: [0.2, 0.8, 0.2, 1] }}
                  >
                    <OpeningArt art={art} name={card.name} phase={displayed.phase} />
                    {isPicked && <span className="opening__ribbon">{tr("fundo")}</span>}
                  </motion.button>
                  </motion.div>
                );
              })}
              </motion.div>
              )}
            </AnimatePresence>
          </div>
  
          <div className="opening__actions">
            {mull && (
              <>
                <button type="button" className="btn-hero" disabled={!canAct} onClick={keep!}>{tr("Ficar com a mão")}<kbd>Enter</kbd>
                </button>
                {redraw && (
                  <button type="button" className="btn-ghost opening__mulligan" disabled={!canAct} onClick={redraw}>
                    Mulligan <kbd>M</kbd>
                  </button>
                )}
              </>
            )}
            {bottom && (
              <button type="button" className="btn-hero" disabled={!canAct || picked.size !== bottom.count} onClick={confirmBottom!}>{tr("Confirmar")}<kbd>Enter</kbd>
              </button>
            )}
          </div>
  
          <ul className="opening__seats" aria-label={tr("a mesa")}>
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
        {/* Both panels use the stage's height, never the hovered card's text. */}
        <div className="opening__side-slot" ref={sideSlot}>
          <Frame width="narrow" className="opening__side">
            <AnimatePresence initial={false}>
              {shown ? (
                <motion.div
                  key={shown.objectId}
                  className="opening__detail"
                  initial={still ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: fx.dur(0.16) }}
                >
                  {pinned && (
                    <button type="button" className="opening__pin" onClick={() => setPinnedId(null)} title={tr("soltar — o painel volta a seguir o mouse")}>
                      <Icon icon={Pin} size={12} />{tr("fixada")}<Icon icon={X} size={12} />
                    </button>
                  )}
                  <OpeningDetail
                    card={shown}
                    def={view.defs[shown.oracleId]}
                    art={artOf(shown.oracleId, shown.faceIndex, shown.printId)}
                  />
                </motion.div>
              ) : (
                <motion.div key="empty" className="opening__detail opening__detail--empty" exit={{ opacity: 0 }}>
                  <span className="opening__detail-slot" aria-hidden />
                  <p>{tr("passe o mouse sobre uma carta para ler o texto dela")}{mull ? tr(" — clique para fixar") : ''}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </Frame>
        </div>
      </div>
    </div>
  );
}

/** A late image is held until motion finishes; replacing it never changes the card's box. */
function OpeningArt({ art, name, phase }: { art?: string; name: string; phase: OpeningPhase }) {
  const readyAtEntry = useRef(preparedArt.ready(art) ? art : undefined);
  const [loaded, setLoaded] = useState<string | undefined>(readyAtEntry.current);
  useEffect(() => {
    let active = true;
    if (art) void preparedArt.prepare(art).then((ok) => { if (active && ok) setLoaded(art); });
    return () => { active = false; };
  }, [art]);
  const visible = art && loaded === art && (readyAtEntry.current === art || phase === 'ready');
  return visible
    ? <img src={art} alt={name} decoding="async" draggable={false} />
    : <span className="opening__card-name">{name}</span>;
}

/** The hovered card read in full, in the stage's own voice: art, gilded name, type line, rules. */
function OpeningDetail({ card, def, art }: { card: ObjectView; def?: CardDefinition; art?: string }) {
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  const cost = manaSymbols(face?.manaCost);
  const manualText = face?.script?.manualText ?? [];
  const scriptSplit = useShowsScriptSplit();
  return (
    <>
      {art ? (
        <img className="opening__detail-img" src={art} alt={card.name} draggable={false} />
      ) : (
        <div className="opening__detail-img opening__detail-img--blank">{card.name}</div>
      )}
      <div className="opening__detail-body">
        <div className="opening__detail-head">
          <strong>{face?.name ?? card.name}</strong>
          {cost.length > 0 && (
            <span className="opening__detail-cost">
              {cost.map((s, i) => (
                <i key={i} className={pipClass(s)}>
                  {pipGlyph(s)}
                </i>
              ))}
            </span>
          )}
        </div>
        {face?.typeLine && <div className="opening__detail-type">{face.typeLine}</div>}
        {face?.oracleText && <p className="opening__detail-text">{face.oracleText}</p>}
        {((scriptSplit && !card.scripted) || manualText.length > 0) && (
          <div className="opening__detail-paper">
            {scriptSplit && (card.scripted ? tr("em parte com a mesa") : tr("papelão — você executa o efeito à mão"))}
            {manualText.length > 0 && (
              <ul>
                {manualText.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </>
  );
}
