import { tr } from '../i18n';
/**
 * A card. With art it is the real thing at the real aspect ratio (5:7); the
 * printed name is already in the scan, so the overlay name lives only in the
 * inspector. Without art it falls back to a text box, so fixtures and
 * unimported cards still render, and so does a scan that failed to load.
 *
 * `layoutId` is the CardId so Motion carries the same physical card between
 * zones (ADR-006).
 */
import { motion } from 'motion/react';
import { memo, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { hidesFace, type CardDefinition, type ObjectView } from '@mtg-runner/engine';
import { Minus, Plus, RotateCcw, RotateCw, X } from 'lucide-react';
import { manaSymbols } from './format';
import { Icon } from './Icon';
import { CardFlyovers, CardStatus, useCardFx } from './CardStatus';
import { KEYWORD_LABEL, statusTitle } from './statusItems';
import { getSettings, subscribeSettings } from '../game/settings';
import { useHandPlayed, useShowsScriptSplit } from './playMode';
import { isRepeatClick } from './tableGestures';
import { EditableNumber } from './EditableNumber';
import { usePtPreview } from './ptPreview';
import { cardName, otherFaceIndexes } from './cardFaces';
import { seeTouch, useTouchedBy } from '../game/touches';
import { markArtFailed, useArtFailed } from './artFailures';
import { noteArtMount } from '../game/artWarmup';

export interface CardBoxProps {
  card: ObjectView;
  def?: CardDefinition;
  layoutId: string;
  art?: string;
  onClick?: () => void;
  /** reports the card under the mouse to the sidebar inspector — purely visual */
  onHover?: () => void;
  selected?: boolean;
  /** outlined: this card is a legal choice right now */
  choosable?: boolean;
  /** faded: a decision is open and this is not one of the options */
  dimmed?: boolean;
  /** incoming attacker (or similar): combat ring even if not a legal choice */
  spotlight?: boolean;
  /** declare-blockers: this creature can be dragged onto an attacker */
  grabbable?: boolean;
  /** declare-blockers: legal drop target for the creature being dragged / armed */
  droppable?: boolean;
  dropHover?: boolean;
  dragging?: boolean;
  attachmentDragging?: boolean;
  /** preview the blocking ring before the engine has the assignment */
  blockingPreview?: boolean;
  badge?: ReactNode;
  compact?: boolean;
  onContextMenu?: (e: MouseEvent) => void;
  /** ctrl/cmd-click toggles this card into the multi-select batch (BatchMenu.tsx) */
  onToggleBatch?: () => void;
  /** part of the current batch selection — its own ring, distinct from `selected` (a decision pick) */
  batchSelected?: boolean;
  /** an attachment controlled by another seat than its host's: outlined in that seat's hue */
  hue?: number;
  /** Upright scan for the sidebar and Alt zoom. Tap tilt, dim and the ↻ mark stay on the board. */
  reference?: boolean;
  /** the hand-played table: a plain click (no modifier) taps or untaps this permanent */
  onTap?: () => void;
  /** the hand-played table: −/+ next to each counter already on the card, sent as a step */
  onAdjustCounter?: (counter: string, delta: number) => void;
  onSetCounter?: (counter: string, count: number) => void;
  /** peeking at the other face: show that face's printed P/T, not the typed preview */
  ignorePtPreview?: boolean;
  /** a long list (library search, graveyard): load the picture only when scrolled near */
  lazy?: boolean;
}

/**
 * Every view arrives as new objects, but shareView.ts keeps an untouched card
 * the same object from step to step. The face below is memoized on that: the
 * handlers a board builds per render (closures over the card) reach it as
 * stable functions that call the newest ones, so one tapped card repaints
 * one card, not the table.
 */
export function CardBox(props: CardBoxProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const stable = useMemo(
    () => ({
      onClick: () => latest.current.onClick?.(),
      onHover: () => latest.current.onHover?.(),
      onContextMenu: (e: MouseEvent) => latest.current.onContextMenu?.(e),
      onToggleBatch: () => latest.current.onToggleBatch?.(),
      onTap: () => latest.current.onTap?.(),
      onAdjustCounter: (counter: string, delta: number) => latest.current.onAdjustCounter?.(counter, delta),
      onSetCounter: (counter: string, count: number) => latest.current.onSetCounter?.(counter, count),
    }),
    [],
  );
  return (
    <CardFace
      {...props}
      onClick={props.onClick && stable.onClick}
      onHover={props.onHover && stable.onHover}
      onContextMenu={props.onContextMenu && stable.onContextMenu}
      onToggleBatch={props.onToggleBatch && stable.onToggleBatch}
      onTap={props.onTap && stable.onTap}
      onAdjustCounter={props.onAdjustCounter && stable.onAdjustCounter}
      onSetCounter={props.onSetCounter && stable.onSetCounter}
    />
  );
}

const CardFace = memo(function CardFace({
  card,
  def,
  layoutId,
  art,
  onClick,
  onHover,
  selected,
  choosable,
  dimmed,
  spotlight,
  grabbable,
  droppable,
  dropHover,
  dragging,
  attachmentDragging,
  blockingPreview,
  badge,
  compact,
  onContextMenu,
  onToggleBatch,
  batchSelected,
  hue,
  reference,
  onTap,
  onAdjustCounter,
  onSetCounter,
  ignorePtPreview,
  lazy,
}: CardBoxProps) {
  const cost = manaSymbols((def?.faces[card.faceIndex] ?? def?.faces[0])?.manaCost);
  const ptPreview = usePtPreview(card.objectId);
  const power = !ignorePtPreview && ptPreview ? ptPreview.power : card.power;
  const toughness = !ignorePtPreview && ptPreview ? ptPreview.toughness : card.toughness;
  const creature = power !== null && toughness !== null;
  const walker = card.types.includes('Planeswalker') && !creature;
  const loyalty = card.counters.loyalty;
  const doesntUntap = card.modifiers.some((m) => m.flags?.includes('doesntUntap'));
  const { flies, dismiss, ptPulse } = useCardFx(card);
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const scriptSplit = useShowsScriptSplit();
  const handPlayed = useHandPlayed();
  const lastTapClick = useRef<number | null>(null);
  // another seat just played, tapped or changed it: its hue until you look (game/touches.ts)
  const touchedBy = useTouchedBy(card.objectId);
  const touched = touchedBy !== null && !reference;
  // a scan that failed to load is the text frame until a background retry gets it
  const artFailed = useArtFailed(art);
  // face down on the battlefield: its controller sees the face, the others the back
  const faceDown = !!card.faceDown && card.zone === 'battlefield';
  const hidden = hidesFace(card);
  const scan = hidden ? '/card-back.jpg' : artFailed ? undefined : art;
  const name = cardName(card);

  const cls = [
    'card',
    scan ? 'card--art' : 'card--text',
    compact ? 'card--compact' : '',
    faceDown && !hidden ? 'card--facedown' : '',
    !reference && card.tapped ? 'card--tapped' : '',
    card.attachedTo !== null ? 'card--attached' : '',
    hue !== undefined ? 'card--foreign' : '',
    doesntUntap ? 'card--stuck' : '',
    selected ? 'card--selected' : '',
    batchSelected ? 'card--batchpicked' : '',
    choosable ? 'card--choosable' : '',
    dimmed ? 'card--dimmed' : '',
    onClick || grabbable || onTap ? 'card--clickable' : '',
    onToggleBatch ? 'card--batchable' : '',
    grabbable ? 'card--grabbable' : '',
    droppable ? 'card--droppable' : '',
    dropHover ? 'card--drop-hover' : '',
    dragging ? 'card--dragging' : '',
    attachmentDragging ? 'card--attachment-dragging' : '',
    card.attacking !== null || spotlight ? 'card--attacking' : '',
    // Pulses only for a real declared attacker, not a spotlight highlight
    // (e.g. a blockers prompt spotlighting an incoming attacker) — the
    // urgency signal is "lethal damage incoming", not "look at this card".
    card.attacking !== null ? 'card--attacking-live' : '',
    card.blocking.length || blockingPreview ? 'card--blocking' : '',
    touched ? 'card--touched' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // ctrl/cmd-click always means "toggle the batch selection", ahead of whatever
  // the card's plain click would otherwise do (a decision pick, most often)
  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (onToggleBatch && (e.ctrlKey || e.metaKey)) {
      e.stopPropagation();
      onToggleBatch();
      return;
    }
    if (onClick) return onClick();
    if (onTap && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      // a double click taps once: its second click would untap it right back
      const repeat = isRepeatClick(lastTapClick.current, e.timeStamp);
      lastTapClick.current = e.timeStamp;
      if (!repeat) onTap();
    }
  };

  return (
    <motion.div
      layout={!dragging}
      layoutId={layoutId}
      className={cls}
      data-object-id={card.objectId}
      data-card-id={card.cardId}
      data-card-creature={card.types.includes('Creature') ? '' : undefined}
      data-card-land={card.types.includes('Land') ? '' : undefined}
      data-reference-card={reference ? '' : undefined}
      data-hue={hue}
      data-touched-by={touched ? touchedBy : undefined}
      style={touched ? { '--touch': `var(--hue-${touchedBy})` } as CSSProperties : undefined}
      onClick={onClick || onToggleBatch || onTap ? handleClick : undefined}
      onMouseEnter={touched ? () => { seeTouch(card.objectId); onHover?.(); } : onHover}
      onFocus={onHover}
      tabIndex={onHover || onContextMenu || onClick || onTap ? 0 : undefined}
      onKeyDown={e => {
        if (onContextMenu && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
          e.preventDefault(); e.stopPropagation();
          const bounds = e.currentTarget.getBoundingClientRect();
          onContextMenu({ preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation(),
            clientX: bounds.left + 16, clientY: bounds.top + 16 } as MouseEvent);
        } else if ((e.key === 'Enter' || e.key === ' ') && (onClick || onTap)) {
          e.preventDefault(); e.stopPropagation();
          if (onClick) onClick(); else onTap?.();
        }
      }}
      onContextMenu={onContextMenu}
      transition={{ duration: 0.22 }}
      title={statusTitle(card)}
    >
      {/* Tilt lives outside Motion: the face flip owns `transform` on card__inner
          (ADR-032), which would otherwise swallow the CSS tap rotate. */}
      <div className="card__tilt">
        {/* keyed by face: a transform remounts the face with a flip, MTGA-style (ADR-032) */}
        <motion.div
          key={`face-${card.faceIndex}`}
          className="card__inner"
          initial={card.faceIndex > 0 ? { rotateY: -180, opacity: 0.4 } : false}
          animate={{ rotateY: 0, opacity: 1 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
        >
        {scan ? (
          <>
            {/* what shows until the Scryfall image arrives (it paints over this) */}
            <span className="card__placeholder" aria-hidden>
              <b>{name}</b>
              <i>{card.types.join(' ')}</i>
            </span>
            <img className="card__art" src={scan} alt={name} draggable={false} loading={lazy ? 'lazy' : undefined}
              ref={noteArtMount} onError={() => markArtFailed(scan)} />
            {settings.showCardNameOverlay && !hidden && <span className="card__name-overlay">{name}</span>}
          </>
        ) : (
          <div className="card__text" title={artFailed ? tr("arte indisponível") : undefined}>
            <div className="card__head">
              <span className="card__name">{name}</span>
              <span className="card__cost">
                {cost.map((s, i) => (
                  <i key={i} className={`pip pip--${s}`}>
                    {s}
                  </i>
                ))}
              </span>
            </div>
            <div className="card__types">
              {card.types.join(' ')}
              {card.subtypes.length ? ` — ${card.subtypes.join(' ')}` : ''}
            </div>
          </div>
        )}

        {/* overlays: readable on art and on the text fallback alike */}
        {creature && (
          <span key={ptPulse} className={`card__pt${ptPulse ? ' is-flash' : ''}`}>
            {power}/{toughness}
            {card.damage > 0 && <em>−{card.damage}</em>}
          </span>
        )}
        {walker && loyalty !== undefined && (
          <span className="card__loyalty" title={tr("lealdade")}>
            {loyalty}
          </span>
        )}
        <CardStatus card={card} compact={compact} />
        {card.isToken && <span className="card__tag">{tr("ficha")}</span>}
        {faceDown && (
          <span className="card__tag card__tag--facedown" title={hidden ? undefined : tr("os outros veem um 2/2 virado para baixo")}>
            {tr("virada para baixo")}
          </span>
        )}
        {!card.scripted && scriptSplit && <span className="card__tag card__tag--paper">{tr("papelão")}</span>}
        {!reference && card.tapped && card.zone === 'battlefield' && (
          <span className="card__tapmark" aria-label={tr("virado")}>
            <Icon icon={RotateCw} size={compact ? 9 : 11} />
          </span>
        )}
        {card.summoningSick && creature && !handPlayed && <span className="card__sick" title={tr("enjoo de invocação")} />}
        {/* the back is public: tell everyone it is there, Alt shows it */}
        {!reference && otherFaceIndexes(card, def).length > 0 && (
          <span className="card__faces" title={tr("tem outra face — segure Alt para ver")}>
            <Icon icon={RotateCcw} size={compact ? 8 : 10} />
          </span>
        )}
        {badge && <div className="card__badge">{badge}</div>}
        {onAdjustCounter && !reference && <CounterSteppers card={card} onAdjust={onAdjustCounter} onSet={onSetCounter} />}
        </motion.div>
        {settings.effectIntensity !== 'off' && (
          <CardFlyovers flies={flies} dismiss={dismiss} reduced={settings.effectIntensity === 'reduced'} speed={settings.animationSpeed} />
        )}
      </div>
    </motion.div>
  );
});

const COUNTER_SHORT: Record<string, string> = { '+1/+1': '+1/+1', '-1/-1': '−1/−1', get loyalty() { return tr("lealdade"); } };

/**
 * The counters already on a card, each with its own −/+ (shown on hover).
 * Creating the first counter of a kind stays in the card menu. The buttons
 * keep their clicks: no tap, no drag, no menu on the card under them.
 */
function CounterSteppers({ card, onAdjust, onSet }: { card: ObjectView; onAdjust: (counter: string, delta: number) => void; onSet?: (counter: string, count: number) => void }) {
  const counters = Object.entries(card.counters).filter(([, n]) => n > 0);
  if (counters.length === 0) return null;
  const keep = (e: { stopPropagation(): void }) => e.stopPropagation();
  const step = (counter: string, delta: number) => (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onAdjust(counter, delta);
  };
  return (
    <div className="card-counters" data-no-gesture onPointerDown={keep} onClick={keep} onContextMenu={keep} onDoubleClick={keep}>
      {counters.map(([counter, n]) => {
        const label = COUNTER_SHORT[counter] ?? KEYWORD_LABEL[counter] ?? counter;
        // an ability counter is on or off: one button takes it off
        if (KEYWORD_LABEL[counter]) return (
          <span key={counter} className="card-counters__row" title={label}>
            <span className="card-counters__label">{label}</span>
            <button type="button" aria-label={tr("tirar {0}", [label])} onClick={step(counter, -n)}>
              <Icon icon={X} size={9} />
            </button>
          </span>
        );
        return (
          <span key={counter} className="card-counters__row" title={`${label}: ${n}`}>
            <button type="button" aria-label={tr("tirar um marcador {0}", [label])} onClick={step(counter, -1)}>
              <Icon icon={Minus} size={9} />
            </button>
            <span className="card-counters__label">
              {label} {onSet ? <EditableNumber value={n} min={0} label={tr("quantidade de {0}", [label])} onCommit={(count) => onSet(counter, count)} /> : <b>{n}</b>}
            </span>
            <button type="button" aria-label={tr("pôr um marcador {0}", [label])} onClick={step(counter, 1)}>
              <Icon icon={Plus} size={9} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/** Someone else's hand: one card back per card, identity withheld (ADR-007). */
export const HiddenBox = memo(function HiddenBox({ layoutId }: { layoutId: string }) {
  return (
    <motion.div layout layoutId={layoutId} className="card card--hidden" transition={{ duration: 0.22 }}>
      <div className="card__tilt">
        <div className="card__inner">
          <img className="card__art" src="/card-back.jpg" alt="" draggable={false}
            onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
        </div>
      </div>
    </motion.div>
  );
});
