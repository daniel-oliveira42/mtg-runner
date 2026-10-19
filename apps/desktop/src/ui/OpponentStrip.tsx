import { tr } from '../i18n';
/**
 * One opponent as a strip across the top of the table (polimento §4.1, R7):
 * the seat bar, then a line of what fights — creatures, planeswalkers and
 * battles as small cards with their P/T, plus any hand card shown to you —
 * and a line of chips for the rest: artifacts, enchantments and everything
 * else, lands with how many are tapped and the colours the untapped ones
 * make (`landPips`).
 *
 * The front line wraps to a second line before it shrinks the cards further;
 * past the floor it keeps two lines and scrolls sideways, and a "+N" chip
 * counts the cards off screen and opens the focus on this seat
 * (stripOverflow.ts). The cards size themselves from the room the line has
 * (styles.css, `.strip__front`), from `--strip-n` cards on one line or
 * `--strip-half` on each of two, whichever reads bigger.
 *
 * A chip opens its cards in a small panel while the mouse is over it, or
 * pinned by a click (Escape closes). Inside, they are the same CardBox as
 * anywhere: the inspector reads them, the right-click menu and the gestures
 * work. A chip lights up when a card in it is a choice right now, since that
 * card is not on screen until the panel opens.
 *
 * That is the compact table ("modo reduzido", settings `permanentsDisplay`).
 * With every permanent in view ("permanentes sempre visíveis") the strip is
 * the seat bar over the same open field as every other vista
 * (`BattlefieldField`): four sections, cards at the one shared size, the
 * hand cards shown to you in a last section, and no chips.
 *
 * The hand is only a number in the bar; its card backs stay mounted under the
 * count (`HandGhosts`), invisible, so a card leaving the hand still flies from
 * there (layoutId, ADR-006).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject, type WheelEvent } from 'react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { Cog, Mountain, RotateCw, Sparkles, type LucideIcon } from 'lucide-react';
import { Battlefield, BattlefieldField, ManaOrb, cardProps, type ZoneProps } from './Board';
import { CardBox, HiddenBox } from './CardBox';
import { ANY_MANA } from './format';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';
import { countOffscreen, stripFrontFits } from './stripOverflow';
import {
  GROUP_LABEL,
  STRIP_CHIP_GROUPS,
  landPips,
  layoutRow,
  revealedHand,
  stripChips,
  stripFrontCount,
  type StripChip,
  type StripChipSummary,
} from './boardLayout';
import { usePileApart } from './pileApart';
import { getSettings, subscribeSettings } from '../game/settings';

type StripZones = Omit<ZoneProps, 'seat'>;

const CHIP_ICON: Record<StripChip, LucideIcon> = { artifact: Cog, enchantment: Sparkles, land: Mountain };

function chipLabel(id: StripChip): string {
  if (id === 'enchantment') return tr("Encantamentos e outros");
  return GROUP_LABEL[id];
}

/** Grace before a hovered panel closes, so the pointer can cross from the chip into it. */
const CLOSE_DELAY = 140;

type StripProps = {
  zones: StripZones;
  seat: Seat;
  bar: ReactNode;
  /** "Prioridade" while this seat holds it (automated table) */
  cue?: ReactNode;
  /** open the focus on this seat (the "+N" chip) */
  onFocus?: () => void;
};

export function OpponentStrip(props: StripProps) {
  const { permanentsDisplay } = useSyncExternalStore(subscribeSettings, getSettings);
  return permanentsDisplay === 'visiveis' ? <OpenStrip {...props} /> : <ReducedStrip {...props} />;
}

/** The seat bar over the open field: every permanent in view. */
function OpenStrip({ zones, seat, bar, cue }: StripProps) {
  const { view } = zones;
  const p = view.players[seat];
  if (!p) return null;
  return (
    <section
      data-hue={seat}
      className={['seat', 'seat--opponent', 'seat--strip', view.turn.active === seat ? 'is-active' : '', p.lost ? 'is-out' : '']
        .filter(Boolean)
        .join(' ')}
      aria-label={p.name}
    >
      {bar}
      <BattlefieldField {...zones} seat={seat} showRevealedHand />
      {cue}
    </section>
  );
}

function ReducedStrip({
  zones,
  seat,
  bar,
  cue,
  onFocus,
}: StripProps) {
  const { view } = zones;
  const p = view.players[seat];
  const apart = usePileApart();
  const n = p ? stripFrontCount(view, seat, apart) : 0;
  const frontRef = useRef<HTMLDivElement>(null);
  const { overflow, offscreen } = useFrontOverflow(frontRef, n);
  if (!p) return null;
  const front = layoutRow(view, seat, 'front', undefined, apart);
  const revealed = revealedHand(view, seat);
  // a mouse wheel scrolls the two lines sideways once they overflow
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!overflow || e.deltaX !== 0 || e.shiftKey) return;
    e.currentTarget.scrollLeft += e.deltaY;
  };
  return (
    <section
      data-hue={seat}
      className={['seat', 'seat--opponent', 'seat--strip', view.turn.active === seat ? 'is-active' : '', p.lost ? 'is-out' : '']
        .filter(Boolean)
        .join(' ')}
      aria-label={p.name}
    >
      {bar}
      <div
        ref={frontRef}
        className={`strip__front${overflow ? ' is-overflow' : ''}`}
        style={{ '--strip-n': Math.max(1, n), '--strip-half': Math.max(1, Math.ceil(n / 2)) } as CSSProperties}
        onWheel={onWheel}
      >
        {front.groups.length > 0 && <Battlefield {...zones} seat={seat} row="front" />}
        {revealed.map((c) => (
          <div key={c.objectId} className="strip__revealed" title={tr("{0} — na mão, revelada", [c.name])}>
            <CardBox
              {...cardProps(c, view, zones.interaction, zones.layoutIdFor(c), zones.onHoverCard, zones.blockDrag, zones.attackDrag, zones.onCardMenu, zones.batchSelect, zones.onToggleBatch)}
            />
            <span className="strip__revealed-tag">{tr("mão")}</span>
          </div>
        ))}
        {n === 0 && <span className="strip__empty">{tr("nenhuma criatura")}</span>}
      </div>
      <div className="strip__chips">
        {stripChips(view, seat).map((chip) => (
          <ChipPanel key={chip.id} chip={chip} zones={zones} seat={seat} />
        ))}
        {offscreen > 0 && (
          <button
            type="button"
            className="strip-more"
            title={tr("{0} fora de vista na faixa — abrir o foco em {1}", [offscreen, p.name])}
            aria-label={tr("{0} fora de vista na faixa — abrir o foco em {1}", [offscreen, p.name])}
            disabled={!onFocus}
            onClick={(e) => {
              e.stopPropagation();
              onFocus?.();
            }}
          >
            +{offscreen}
          </button>
        )}
      </div>
      {cue}
    </section>
  );
}

/**
 * Whether the front line has more cards than two lines hold at the smallest
 * size (then it scrolls sideways), and how many are off screen right now.
 * Remeasured on resize, on scroll and whenever the strip renders.
 */
function useFrontOverflow(ref: RefObject<HTMLDivElement | null>, n: number) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [offscreen, setOffscreen] = useState(0);
  const overflow = !!size && !stripFrontFits(n, size.w, size.h);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const cs = getComputedStyle(el);
      const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  const count = () => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const next = overflow ? countOffscreen(box, frontItems(el).map((c) => c.getBoundingClientRect())) : 0;
    setOffscreen((prev) => (prev === next ? prev : next));
  };
  useLayoutEffect(count);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener('scroll', count, { passive: true });
    return () => el.removeEventListener('scroll', count);
  });
  return { overflow, offscreen };
}

/** The line's items: one per card or pile, through the wrappers that only group them (`display: contents`). */
function frontItems(el: Element): Element[] {
  const out: Element[] = [];
  for (const child of el.children) {
    if (getComputedStyle(child).display === 'contents') out.push(...frontItems(child));
    else out.push(child);
  }
  return out;
}

/** Something in this chip is a choice, part of your selection or in a spotlight right now. */
function chipLive(objects: readonly ObjectView[], zones: StripZones): boolean {
  const { interaction, batchSelect } = zones;
  return objects.some(
    (o) => interaction.choosable.has(o.objectId) || !!interaction.spotlight?.has(o.objectId) || !!batchSelect?.has(o.objectId),
  );
}

function ChipPanel({ chip, zones, seat }: { chip: StripChipSummary; zones: StripZones; seat: Seat }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useDismiss(pinned ? () => setPinned(false) : null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  // nothing left to show: a pinned panel closes by itself
  useEffect(() => {
    if (chip.count === 0) setPinned(false);
  }, [chip.count]);
  if (chip.count === 0 && chip.id !== 'land') return null;

  const enter = () => {
    if (timer.current) clearTimeout(timer.current);
    setHover(true);
  };
  const leave = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setHover(false), CLOSE_DELAY);
  };
  const open = (hover || pinned) && chip.count > 0;
  const live = chipLive(chip.objects, zones);
  const { row, groups } = STRIP_CHIP_GROUPS[chip.id];
  const label = chipLabel(chip.id);
  const lands = chip.id === 'land' ? landPips(zones.view, seat) : [];
  const title = [
    `${chip.count} ${label.toLowerCase()}`,
    chip.tapped > 0 ? tr("{0} virado(s)", [chip.tapped]) : '',
    live ? tr("tem carta que você pode usar agora") : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <span
      className={`strip-chip strip-chip--${chip.id}${live ? ' is-live' : ''}${open ? ' is-open' : ''}${chip.count === 0 ? ' is-empty' : ''}`}
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      <button
        type="button"
        className="strip-chip__btn"
        title={title}
        aria-label={title}
        aria-expanded={open}
        disabled={chip.count === 0}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((v) => !v);
        }}
      >
        <Icon icon={CHIP_ICON[chip.id]} size={12} />
        <b>{chip.count}</b>
        {chip.tapped > 0 && (
          <span className="strip-chip__tapped">
            <Icon icon={RotateCw} size={9} />
            {chip.tapped}
          </span>
        )}
        {lands.length > 0 && (
          <span className="strip-chip__pips">
            {lands.map(([symbol, k]) => (
              <ManaOrb key={symbol} symbol={symbol} n={k} title={tr("{0} terreno(s) desvirado(s) que gera(m) {1}", [k, symbol === ANY_MANA ? tr("qualquer cor") : symbol])} />
            ))}
          </span>
        )}
      </button>
      {open && (
        <div className="strip-pop" role="group" aria-label={label}>
          <Battlefield {...zones} seat={seat} row={row} groups={groups} />
        </div>
      )}
    </span>
  );
}

/** An opponent's hand as invisible card backs under the bar's count: the place a card leaving it flies from. */
export function HandGhosts({ view, seat, hiddenLayoutId }: { view: PlayerView; seat: Seat; hiddenLayoutId: ZoneProps['hiddenLayoutId'] }) {
  const hidden = (view.zones[seat]?.hand ?? []).filter((c) => 'hidden' in c);
  if (hidden.length === 0) return null;
  return (
    <span className="hand-ghosts" aria-hidden>
      {hidden.map((c) => (
        <HiddenBox key={c.objectId} layoutId={hiddenLayoutId(c.objectId)} />
      ))}
    </span>
  );
}
