import { plural, tr, useLanguage } from '../i18n';
/**
 * The zones. Everything here renders `view` — the PlayerView of the event being
 * animated — and reports clicks upward; none of it knows a rule.
 *
 * No AnimatePresence on purpose: an exiting card would stay mounted while the
 * card arriving in the next zone mounts, so two elements would hold the same
 * `layoutId` at once and the hand→campo handoff would break. Movement is what
 * matters here, and layoutId already gives it.
 */
import { HorizontalScroll } from './HorizontalScroll';
import { motion } from 'motion/react';
import { memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { hidesFace, MANA_TYPES, type CardDefinition, type CardId, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import { ArrowRight, Award, Ban, Castle, Crown, EyeOff, GripVertical, Link, RotateCw, Sparkles, StickyNote, TriangleAlert, X, Zap } from 'lucide-react';
import { PLAYER_COUNTER_ICON } from './playerCounters';
import { CardBox, HiddenBox } from './CardBox';
import { artOf } from '../game/setup';
import { artCrop } from '../game/deckGallery';
import { ANY_MANA, COUNTER_LABEL, manaPoolOf, manaSourceSymbols, pipClass, pipGlyph } from './format';
import type { AttackDrag, BlockDrag, Interaction } from './interaction';
import { isLegalAttack } from './attackAssign';
import { Icon } from './Icon';
import { LifeCount } from './LifeCount';
import { useLifePreview, type LifePreviewStore } from './lifePreviewStore';
import { EditableNumber } from './EditableNumber';
import { PlayerTimers } from './TableTimers';
import { STACK_KIND_LABEL, stackEntries } from './stackView';
import { GROUP_LABEL, GROUP_SINGULAR, landPips, layoutRow, layoutSections, reorderPiles, revealedHand, splitAttachments, type BoardPile, type BoardRow, type BoardSlot, type PermanentGroup } from './boardLayout';
import { applyHandOrder, reorderByPointer } from './handOrder';
import { canSnapAttachment, isDraggableAttachment, type AttachmentDrag } from './attachmentDrag';
import { handlesCard } from './ownSide';
import { commanderDamageRows, commanderDamageTaken } from './commandZone';
import { usePlateOf } from './frontdoor/seatPlate';
import { useDismiss } from './useDismiss';
import { PopoverPanel, usePopover } from './Popover';
import { usePileApart } from './pileApart';
import { dangersOf, dangerTitle } from './danger';
import { EmblemBadge } from './EmblemArt';
import { cardName } from './cardFaces';

/** What's under the mouse right now, for the sidebar inspector (see CardInspector.tsx). */
export interface InspectedCard {
  card: ObjectView;
  def?: CardDefinition;
  art?: string;
  /** a permanent's attachments, for the inspector's list (Table.tsx fills it from the live view) */
  attachments?: InspectedCard[];
  /** from the narrative log — not on the board; keep as-is instead of re-resolving */
  archived?: boolean;
}

export interface ZoneProps {
  view: PlayerView;
  seat: Seat;
  interaction: Interaction;
  layoutIdFor: (card: ObjectView) => string;
  hiddenLayoutId: (objectId: ObjectId) => string;
  /** Purely visual — not a game decision, so it stays out of Interaction. */
  onHoverCard?: (info: InspectedCard) => void;
  blockDrag?: BlockDrag | null;
  attackDrag?: AttackDrag | null;
  attachmentDrag?: Pick<AttachmentDrag, 'from' | 'hover'> | null;
  attachmentEnabled?: boolean;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
  onOpenZone?: (seat: Seat, zone: 'graveyard' | 'exile') => void;
  onCounterStack?: (stackId: number) => void;
  /** cards ctrl/cmd-clicked into the current batch selection (BatchMenu.tsx) */
  batchSelect?: Set<ObjectId>;
  onToggleBatch?: (objectId: ObjectId) => void;
  /** a ctrl/cmd-click on a pile: the whole pile in or out of the batch selection */
  onToggleBatchMany?: (objectIds: ObjectId[]) => void;
  /** the hand-played table: a plain click on your own permanent taps or untaps it */
  onTapCard?: (card: ObjectView) => void;
  /** the hand-played table: −/+ on a counter already on a permanent */
  onAdjustCounter?: (card: ObjectView, counter: string, delta: number) => void;
  onSetCounter?: (card: ObjectView, counter: string, count: number) => void;
  /** the hand-played table: a reorder in your hand left the strip and becomes a move (useTableGestures.ts) */
  onHandDragOut?: (objectId: ObjectId, e: PointerEvent, rect: DOMRect, grab: { x: number; y: number }) => void;
  /** the hand-played table: put a stack item at `position` from the top (0 = top) */
  onReorderStack?: (stackId: number, position: number) => void;
  /** the hand-played table: a text item on top of the stack, from no card (StackDock.tsx) */
  onStackNote?: (text: string) => void;
  /** the hand-played table: lay your own permanents out — `objectIds` (a card or a pile) go right before `before` (`null` = last) */
  onReorderPermanents?: (objectIds: ObjectId[], before: ObjectId | null) => void;
  /** the hand-played table: a reorder in your section of the field left it and becomes a move (useTableGestures.ts) */
  onFieldDragOut?: (objectId: ObjectId, e: PointerEvent, rect: DOMRect, grab: { x: number; y: number }) => void;
}

/** A reorder in the hand turns into a move once the pointer is this far outside the strip. */
const HAND_EXIT = 16;

export function cardProps(
  card: ObjectView,
  view: PlayerView,
  i: Interaction,
  layoutId: string,
  onHoverCard?: (info: InspectedCard) => void,
  blockDrag?: BlockDrag | null,
  attackDrag?: AttackDrag | null,
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void,
  batchSelect?: Set<ObjectId>,
  onToggleBatch?: (objectId: ObjectId) => void,
) {
  const choosable = i.choosable.has(card.objectId);
  const reservable = !!i.reservable?.has(card.objectId);
  const spotlight = !!i.spotlight?.has(card.objectId);
  const inCombat = card.attacking !== null || card.blocking.length > 0;
  const block = i.block;
  const attack = i.attack;
  const blockSource = blockDrag?.from ?? block?.armed ?? null;
  const blockLegal = blockSource !== null ? (block?.canBlock.get(blockSource) ?? []) : [];
  const blockDroppable = blockLegal.includes(card.objectId);
  const blockingPreview = !!block?.assignments.has(card.objectId);
  const blockedBy = block ? [...block.assignments.values()].filter((id) => id === card.objectId).length : 0;

  const attackSource = attackDrag?.from ?? attack?.armed ?? null;
  const pwDroppable =
    attackSource !== null &&
    attack !== undefined &&
    attack.planeswalkers.has(card.objectId) &&
    isLegalAttack(attack.canAttack, attack.planeswalkers, attackSource, {
      kind: 'planeswalker',
      objectId: card.objectId,
      controller: attack.planeswalkers.get(card.objectId)!,
    });
  const attackingPreview = !!attack?.assignments.has(card.objectId);
  const droppable = blockDroppable || pwDroppable;
  const dropHover =
    (blockDrag?.hover === card.objectId && blockDroppable) ||
    (attackDrag?.hoverObject === card.objectId && pwDroppable);
  const dragging = blockDrag?.from === card.objectId || attackDrag?.from === card.objectId;
  const grabbable = !!block?.canBlock.has(card.objectId) || !!attack?.canAttack.has(card.objectId);

  const def = view.defs[card.oracleId];
  const art = artOf(card.oracleId, card.faceIndex, card.printId);
  // the stack is the engine's to move (manual.counter lives on the stack item),
  // so a spell there is never part of a batch selection either
  const batchable = !!onToggleBatch && card.zone !== 'stack' && handlesCard(view, view.viewer, card);
  return {
    card,
    def,
    art,
    layoutId,
    choosable,
    spotlight,
    grabbable,
    droppable,
    dropHover,
    dragging,
    blockingPreview: blockingPreview || attackingPreview,
    badge: blockedBy > 0 ? blockedBy : undefined,
    // Combatants stay readable: a blockers prompt would otherwise fade the
    // incoming attackers (only your blockers are `choosable`) and a priority
    // window would fade the whole combat.
    dimmed:
      !!i.dim && !choosable && !reservable && !spotlight && !inCombat && !droppable && !blockingPreview && !attackingPreview,
    selected: i.selected.has(card.objectId) || block?.armed === card.objectId || attack?.armed === card.objectId,
    batchSelected: !!batchSelect?.has(card.objectId),
    onClick: (choosable || reservable) && i.onCard ? () => i.onCard!(card.objectId) : undefined,
    onToggleBatch: batchable ? () => onToggleBatch!(card.objectId) : undefined,
    onHover: onHoverCard ? () => onHoverCard({ card, def, art }) : undefined,
    onContextMenu: onCardMenu
      ? (e: MouseEvent) => {
          e.preventDefault();
          onCardMenu(card, e);
        }
      : undefined,
  };
}

function groupTitle(id: PermanentGroup, count: number, tapped: number): string {
  const label = count === 1 ? GROUP_SINGULAR[id] : GROUP_LABEL[id].toLowerCase();
  if (tapped === 0) return `${count} ${label}`;
  return `${count} ${label}. ${tr('Viradas: {0} · Desviradas: {1}', [tapped, count - tapped])}`;
}

/**
 * One battlefield row of one seat in the compact table ("modo reduzido"),
 * organized by boardLayout.ts: named sections, identical copies piled,
 * attachments peeking out behind their host. Each card is still its own
 * CardBox with its own `layoutId` and `data-object-id`, so the hand→campo
 * flight, combat arrows, anchored prompts and the marquee find it exactly as
 * before.
 *
 * The row's metrics go to CSS as `--n` (card widths), `--gutter` (px of gaps)
 * and `--stackh` (tallest host + attachments, in card heights): the focused
 * vista (styles.css) sizes cards to fit the row with them. No effect on the
 * classic table, which scrolls sideways instead.
 */
export const Battlefield = memo(function Battlefield({ row, groups: only, ...zones }: Omit<ZoneProps, 'hiddenLayoutId'> & { row: BoardRow; groups?: readonly PermanentGroup[] }) {
  useLanguage();
  const apart = usePileApart();
  const { groups, metrics } = layoutRow(zones.view, zones.seat, row, only, apart);
  // No card of this row on the board: the section does not exist, so it cannot
  // reserve a band. The seat only keeps hand, lands and non-land permanents.
  if (groups.length === 0) return null;
  // creatures and support share a band at one size; only the land row is smaller
  const compact = row === 'back';
  return (
    <HorizontalScroll label={tr("Campo de batalha")} className="horizontal-scroll--board">
      <div
        className={`row row--board row--${row}`}
        style={{ '--n': metrics.n, '--gutter': `${metrics.gutter}px`, '--stackh': metrics.stackh } as CSSProperties}
      >
        {groups.map((g) => (
          <BoardGroup key={g.id} {...zones} id={g.id} label={g.label} count={g.count} tapped={g.tapped} piles={g.piles} title={groupTitle(g.id, g.count, g.tapped)} compact={compact} />
        ))}
      </div>
    </HorizontalScroll>
  );
});

/**
 * One seat's whole battlefield with every permanent in view ("permanentes
 * sempre visíveis"): the same four open sections in every vista
 * (`layoutSections`), cards at one size for every player, wrapping onto new
 * lines; the field scrolls when they do not fit. An opponent's strip also
 * shows the hand cards revealed to you, in a last section.
 */
export const BattlefieldField = memo(function BattlefieldField({ landsAbove = false, showRevealedHand = false, ...zones }: Omit<ZoneProps, 'hiddenLayoutId'> & {
  landsAbove?: boolean;
  showRevealedHand?: boolean;
}) {
  useLanguage();
  const apart = usePileApart();
  const sections = layoutSections(zones.view, zones.seat, apart, landsAbove);
  const revealed = showRevealedHand ? revealedHand(zones.view, zones.seat) : [];
  return (
    <div className="battlefield-field">
      {sections.map((s) => (
        <div key={s.id} className={`zone zone--board zone--${s.row === 'back' ? 'back' : 'field'}`}>
          <BoardGroup {...zones} id={s.id} label={s.label} count={s.count} tapped={s.tapped} piles={s.piles} title={tr('Viradas: {0} · Desviradas: {1}', [s.tapped, s.count - s.tapped])} standalone />
        </div>
      ))}
      {revealed.length > 0 && (
        <section className="board-group board-group--revealed" aria-label={tr("Mão")}>
          <header className="board-group__head"><span>{tr("Mão")}</span><b>{revealed.length}</b></header>
          <div className="board-group__cards">
            {revealed.map((c) => (
              <div key={c.objectId} className="strip__revealed" title={tr("{0} — na mão, revelada", [c.name])}>
                <CardBox {...cardProps(c, zones.view, zones.interaction, zones.layoutIdFor(c), zones.onHoverCard, zones.blockDrag, zones.attackDrag, zones.onCardMenu, zones.batchSelect, zones.onToggleBatch)} />
                <span className="strip__revealed-tag">{tr("mão")}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {sections.length === 0 && <span className="strip__empty">{tr("nenhuma permanente")}</span>}
    </div>
  );
});

/**
 * Your own section of the field, dragged into a new order — the hand's
 * gesture (Hand below): past the threshold the pile follows the pointer live,
 * inside its type group (`reorderPiles`); leaving the section hands the same
 * press to the move to another zone, and it never turns back. The release
 * sends `manual.reorderPermanents`, and the preview holds until the next view
 * comes in, so the round trip to the room does not flicker.
 */
function useFieldSort(
  piles: readonly BoardPile[],
  view: PlayerView,
  seat: Seat,
  onReorder: ZoneProps['onReorderPermanents'],
  onDragOut: ZoneProps['onFieldDragOut'],
) {
  const ref = useRef<HTMLElement>(null);
  const [preview, setPreview] = useState<{ keys: string[]; held: boolean } | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const drag = useRef<{ key: string; id: ObjectId; x: number; y: number; active: boolean; last: { objectIds: ObjectId[]; before: ObjectId | null } | null } | null>(null);
  // a new view is the table's answer (or someone else's move): it wins over a held preview
  useEffect(() => setPreview((p) => (p?.held ? null : p)), [view]);

  const byKey = new Map(piles.map((p) => [p.key, p]));
  const shown = preview
    ? [...preview.keys.flatMap((k) => byKey.get(k) ?? []), ...piles.filter((p) => !preview.keys.includes(p.key))]
    : piles;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const enabled = !!onReorder && seat === view.viewer && piles.length > 1;

  const rectOf = (k: string) => ref.current?.querySelector<HTMLElement>(`[data-pile-key="${CSS.escape(k)}"]`)?.getBoundingClientRect();

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
      d.active = true;
      setKey(d.key);
    }
    // Out of the section: the preview is dropped and the same gesture becomes
    // a move to another zone. It never turns back into a reorder.
    const box = ref.current?.getBoundingClientRect();
    if (onDragOut && box && (e.clientX < box.left - HAND_EXIT || e.clientX > box.right + HAND_EXIT || e.clientY < box.top - HAND_EXIT || e.clientY > box.bottom + HAND_EXIT)) {
      const card = ref.current?.querySelector<HTMLElement>(`[data-object-id="${d.id}"]`);
      drag.current = null;
      setPreview(null);
      setKey(null);
      if (card) {
        const rect = card.getBoundingClientRect();
        onDragOut(d.id, e, rect, { x: d.x - rect.left, y: d.y - rect.top });
      }
      return;
    }
    const next = reorderPiles(shownRef.current, d.key, { x: e.clientX, y: e.clientY }, rectOf);
    if (!next) return;
    d.last = { objectIds: next.objectIds, before: next.before };
    setPreview({ keys: next.keys, held: false });
  };

  const finish = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    setKey(null);
    if (d?.active && commit) {
      // the click this release produces is the end of a reorder, not a tap
      const swallow = (ev: globalThis.MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      if (d.last && onReorder) {
        onReorder(d.last.objectIds, d.last.before);
        setPreview((p) => (p ? { ...p, held: true } : p));
        return;
      }
    }
    setPreview(null);
  };

  // listens on the window from the press on, like the hand: a quick flick may
  // already be outside the section on its first move
  const press = (e: ReactPointerEvent, pileKey: string, id: ObjectId) => {
    if (!enabled || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    // a press on an attachment strip is not a press on its host
    if ((e.target as Element).closest('[data-object-id]')?.getAttribute('data-object-id') !== String(id)) return;
    drag.current = { key: pileKey, id, x: e.clientX, y: e.clientY, active: false, last: null };
    const pointerId = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) onMove(ev);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      finish(ev.type === 'pointerup');
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return {
    ref,
    enabled,
    key,
    piles: shown,
    press,
    /** a lone card is its own pile: its stack carries the pile's key */
    single: (k: string) => byKey.get(k)?.slots.length === 1,
  };
}

/**
 * One named section of permanents: its head (count, tapped, and for the
 * lands of an open field the colours they make) over its piles and
 * attachment stacks. `standalone` is an open-field section, not part of a
 * row: it carries the `row--board` hook itself, which the attachment drag,
 * the impact layer and the tutorial look cards up by.
 */
function BoardGroup({
  id,
  label,
  count,
  tapped,
  piles,
  title,
  compact,
  standalone = false,
  view,
  seat,
  interaction,
  layoutIdFor,
  onHoverCard,
  blockDrag,
  attackDrag,
  attachmentDrag,
  attachmentEnabled,
  onCardMenu,
  batchSelect,
  onToggleBatch,
  onToggleBatchMany,
  onTapCard,
  onAdjustCounter,
  onSetCounter,
  onReorderPermanents,
  onFieldDragOut,
}: Omit<ZoneProps, 'hiddenLayoutId'> & {
  id: string;
  label: string;
  count: number;
  tapped: number;
  piles: readonly BoardPile[];
  title: string;
  compact?: boolean;
  standalone?: boolean;
}) {
  const lands = standalone && id === 'land' ? landPips(view, seat) : [];
  const sorting = useFieldSort(piles, view, seat, onReorderPermanents, onFieldDragOut);
  const source = attachmentDrag ? view.battlefield.find((o) => o.objectId === attachmentDrag.from) : undefined;
  // a ctrl/cmd-click on any copy of a pile selects (or drops) the whole pile
  const pileIds = new Map<ObjectId, ObjectId[]>();
  for (const p of piles) if (p.slots.length > 1) for (const s of p.slots) pileIds.set(s.host.objectId, p.slots.map((t) => t.host.objectId));
  const props = (o: ObjectView) => ({
    ...cardProps(o, view, interaction, layoutIdFor(o), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch),
    ...(onToggleBatch && onToggleBatchMany && pileIds.has(o.objectId) && handlesCard(view, view.viewer, o) ? { onToggleBatch: () => onToggleBatchMany(pileIds.get(o.objectId)!) } : {}),
    ...(attachmentEnabled ? {
      grabbable: isDraggableAttachment(o) && handlesCard(view, view.viewer, o),
      droppable: !!source && canSnapAttachment(source, o, view.battlefield),
      dropHover: attachmentDrag?.hover === o.objectId,
      dragging: attachmentDrag?.from === o.objectId,
      attachmentDragging: attachmentDrag?.from === o.objectId,
      ...(source && (source.objectId === o.objectId || canSnapAttachment(source, o, view.battlefield)) ? { dimmed: false } : {}),
    } : {}),
    onTap: onTapCard && o.controller === view.viewer ? () => onTapCard(o) : undefined,
    onAdjustCounter: onAdjustCounter && handlesCard(view, view.viewer, o) ? (counter: string, delta: number) => onAdjustCounter(o, counter, delta) : undefined,
    onSetCounter: onSetCounter && handlesCard(view, view.viewer, o) ? (counter: string, count: number) => onSetCounter(o, counter, count) : undefined,
  });
  // A pile opens up while a decision offers any copy in it (a target, a cost,
  // a payment), so every copy can be chosen. Not for `reservable`:
  // every untapped mana source is one at your priority, and your lands would
  // never pile — reserving is a side click on the visible copy.
  const live = (o: ObjectView) => !!attachmentDrag || interaction.choosable.has(o.objectId) || !!batchSelect?.has(o.objectId);
  // Combat declarations open every pile: each token attacks, blocks or is
  // blocked on its own. A pile selected whole stays closed (ctrl-click took it
  // all); one selected in part opens, so you see which copies are in. A token
  // pile never opens on hover: twenty Soldiers would push the row sideways
  // under the mouse; a click taps the top copy, and "Separar" (CardMenu.tsx)
  // lays them out.
  const combat = !!interaction.attack || !!interaction.block;
  // your own permanents reorder by dragging inside their section; a card in a
  // selection of several still moves with the selection
  const sortable = (host: ObjectView) => sorting.enabled && !combat && !attachmentDrag && !(batchSelect && batchSelect.size > 1 && batchSelect.has(host.objectId));
  const spread = (p: BoardPile) => {
    const picked = p.slots.filter((s) => batchSelect?.has(s.host.objectId)).length;
    const open = (o: ObjectView) => interaction.choosable.has(o.objectId) || interaction.selected.has(o.objectId) || !!interaction.spotlight?.has(o.objectId);
    return combat || !!attachmentDrag || p.slots.some((s) => open(s.host)) || (picked > 0 && picked < p.slots.length);
  };
  // A live attachment always takes one of the shown strips; the stack opens
  // only when more are live than fit (several equips at your priority, a drag),
  // so a tucked one is never the thing to aim at. Tucked cards stay mounted
  // behind the strips: their layoutId flights, arrows and anchored prompts
  // still find them.
  const stack = (slot: BoardSlot, pileKey: string) => {
    const { shown, tucked } = splitAttachments(slot.host, slot.attached, live);
    const open = tucked.length === 0 || tucked.some(live);
    const box = (a: ObjectView) => (
      <CardBox
        key={a.objectId}
        {...props(a)}
        compact={compact}
        hue={a.controller !== slot.host.controller ? a.controller : undefined}
      />
    );
    const hostProps = props(slot.host);
    const sorts = sortable(slot.host);
    const lone = sorting.single(pileKey);
    return (
      <div
        key={slot.host.objectId}
        className={`card-stack${lone && sorting.key === pileKey ? ' is-sorting' : ''}`}
        style={{ '--peek': open ? slot.openPeek : slot.peek } as CSSProperties}
        data-pile-key={lone ? pileKey : undefined}
        data-board-sortable={sorts ? slot.host.objectId : undefined}
        onPointerDown={sorts ? (e) => sorting.press(e, pileKey, slot.host.objectId) : undefined}
      >
        {open ? (
          slot.attached.map(box)
        ) : (
          <>
            <div className="card-stack__tucked">{tucked.map(box)}</div>
            {shown.map(box)}
            <span
              className="card-stack__more"
              title={tr("mais {0} anexo{1}: {2}", [tucked.length, tucked.length === 1 ? '' : 's', tucked.map(cardName).join(', ')])}
              onMouseEnter={hostProps.onHover}
            >
              <Icon icon={Link} size={9} />+{tucked.length}
            </span>
          </>
        )}
        <CardBox {...hostProps} compact={compact} />
      </div>
    );
  };
  return (
    <section
      ref={sorting.ref}
      className={`board-group board-group--${id}${standalone ? ' row--board' : ''}`}
      data-battlefield-section={standalone ? id : undefined}
      aria-label={label}
    >
      <header className="board-group__head" title={title}>
        <span className="board-group__label">{label}</span>
        <b className="board-group__count">{count}</b>
        {tapped > 0 && (
          <span className="board-group__tapped">
            <Icon icon={RotateCw} size={9} />
            {tapped}
          </span>
        )}
        {lands.length > 0 && (
          <span className="board-group__pips">
            {lands.map(([symbol, n]) => (
              <ManaOrb key={symbol} symbol={symbol} n={n} title={tr("{0} terreno(s) desvirado(s) que gera(m) {1}", [n, symbol === ANY_MANA ? tr("qualquer cor") : symbol])} />
            ))}
          </span>
        )}
      </header>
      <div className="board-group__cards">
        {sorting.piles.map((p) =>
          p.slots.length === 1 ? (
            stack(p.slots[0]!, p.key)
          ) : (
            <div
              key={p.key}
              data-pile-key={p.key}
              className={`card-pile${p.slots[0]!.host.isToken ? ' card-pile--tokens' : ''}${spread(p) ? ' is-spread' : ''}${sorting.key === p.key ? ' is-sorting' : ''}`}
              title={tr("{0}× {1} — clique vira uma; ctrl-clique seleciona todas; o menu tem Virar todas e Separar", [p.slots.length, p.slots[0]!.host.name])}
            >
              {p.slots.map((slot) => stack(slot, p.key))}
              <span className="card-pile__count">×{p.slots.length}</span>
            </div>
          ),
        )}
      </div>
    </section>
  );
}

export const Hand = memo(function Hand({ view, seat, interaction, layoutIdFor, hiddenLayoutId, onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch, onHandDragOut }: ZoneProps) {
  useLanguage();
  const raw = view.zones[seat]?.hand ?? [];
  const sortable = view.viewer === seat && raw.length > 1 && raw.every((c) => !('hidden' in c));
  const rowRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: ObjectId; x: number; y: number; active: boolean } | null>(null);
  const [saved, setSaved] = useState<ObjectId[] | null>(null);
  const [preview, setPreview] = useState<ObjectId[] | null>(null);
  const [sortingId, setSortingId] = useState<ObjectId | null>(null);
  const ids = raw.map((c) => c.objectId);
  const visualIds = preview ?? applyHandOrder(ids, saved);
  const visualRef = useRef(visualIds);
  visualRef.current = visualIds;
  const byId = new Map(raw.map((c) => [c.objectId, c]));
  const hand = visualIds.map((id) => byId.get(id)).filter((c): c is (typeof raw)[number] => !!c);

  const centerOf = (id: ObjectId) => {
    const el = rowRef.current?.querySelector<HTMLElement>(`[data-object-id="${id}"]`);
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2;
  };

  // The reorder listens on the window from the press on: a quick flick may
  // already be outside the strip on its first move, and must still turn into
  // a move to another zone instead of being lost.
  const onPointerDown = (e: ReactPointerEvent, id: ObjectId) => {
    if (!sortable || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    drag.current = { id, x: e.clientX, y: e.clientY, active: false };
    const pointerId = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) onPointerMove(ev);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      finishDrag(ev.type === 'pointerup');
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
      d.active = true;
      setSortingId(d.id);
    }
    // Out of the strip: the reorder preview is dropped and the same gesture
    // becomes a move to another zone. It never turns back into a reorder.
    const strip = rowRef.current?.getBoundingClientRect();
    if (
      onHandDragOut &&
      strip &&
      (e.clientX < strip.left - HAND_EXIT || e.clientX > strip.right + HAND_EXIT || e.clientY < strip.top - HAND_EXIT || e.clientY > strip.bottom + HAND_EXIT)
    ) {
      const card = rowRef.current?.querySelector<HTMLElement>(`[data-object-id="${d.id}"]`);
      drag.current = null;
      setPreview(null);
      setSortingId(null);
      if (card) {
        const rect = card.getBoundingClientRect();
        onHandDragOut(d.id, e, rect, { x: d.x - rect.left, y: d.y - rect.top });
      }
      return;
    }
    const current = visualRef.current;
    const next = reorderByPointer(current, d.id, e.clientX, centerOf);
    if (next.join() !== current.join()) {
      visualRef.current = next;
      setPreview(next);
    }
  };

  const finishDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (d?.active && commit) {
      // the click this release produces is the end of a reorder, not a click on a card
      const swallow = (ev: globalThis.MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      setSaved(visualRef.current);
    }
    setPreview(null);
    setSortingId(null);
  };

  return (
    <HorizontalScroll label={tr("Mão")} className="horizontal-scroll--hand">
      <div
        ref={rowRef}
        className="row row--hand"
        data-zone="hand"
        data-zone-seat={seat}
        data-hand-sortable={sortable ? '' : undefined}
        style={{ '--n': Math.max(1, hand.length) } as CSSProperties}
      >
        {hand.map((c) =>
          'hidden' in c ? (
            <HiddenBox key={c.objectId} layoutId={hiddenLayoutId(c.objectId)} />
          ) : (
            <div
              key={c.objectId}
              className={sortingId === c.objectId ? 'hand-slot is-sorting' : 'hand-slot'}
              onPointerDown={sortable ? (e) => onPointerDown(e, c.objectId) : undefined}
            >
              <CardBox {...cardProps(c, view, interaction, layoutIdFor(c), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch)} />
            </div>
          ),
        )}
        {hand.length === 0 && <span className="row__empty">{tr("mão vazia")}</span>}
      </div>
    </HorizontalScroll>
  );
});

/**
 * The stack, top first (stackView.ts): the item that resolves next is the big
 * row, the rest are numbered below it. Each row carries its controller's hue,
 * what kind of thing it is and what it points at. A spell is its own card
 * (same `layoutId` as in hand, so casting flies it here, and the
 * `data-object-id` an anchored prompt looks for); an ability shows its
 * source's art.
 */
export function Stack({ view, interaction, layoutIdFor, onHoverCard, blockDrag, attackDrag, onCardMenu, onCounterStack, onReorderStack }: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'>) {
  const listRef = useRef<HTMLOListElement>(null);
  // the order being dragged into, top first — local until the host takes it
  const [preview, setPreview] = useState<number[] | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const cancelReorder = useRef<(() => void) | null>(null);
  // Escape puts the item back before it closes the stack panel
  useDismiss(draggingId !== null ? () => cancelReorder.current?.() : null);
  const base = stackEntries(view);
  const byId = new Map(base.map((e) => [e.stackId, e]));
  const entries = preview ? preview.map((id) => byId.get(id)).filter((e): e is (typeof base)[number] => !!e) : base;
  if (entries.length === 0) return <p className="stack stack--empty">{tr("Nada na stack")}</p>;

  // A grip on each item: drag it up or down the list. The click after it is the end of the drag.
  const startReorder = (ev: ReactPointerEvent, stackId: number) => {
    if (!onReorderStack || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const pointerId = ev.pointerId;
    let order = base.map((e) => e.stackId);
    const centerOf = (id: number) => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-stack-id="${id}"]`);
      if (!el) return undefined;
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    setDraggingId(stackId);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const next = reorderByPointer(order, stackId, e.clientY, centerOf);
      if (next.join() !== order.join()) {
        order = next;
        setPreview(next);
      }
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      cancelReorder.current = null;
      setPreview(null);
      setDraggingId(null);
      const position = order.indexOf(stackId);
      if (commit && position !== base.findIndex((e) => e.stackId === stackId)) onReorderStack(stackId, position);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === pointerId) finish(true);
    };
    const cancel = () => finish(false);
    cancelReorder.current = cancel;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  return (
    <ol className="stack" ref={listRef}>
      {entries.map((e, i) => {
        const art = e.source && !hidesFace(e.source) ? artOf(e.source.oracleId, e.source.faceIndex, e.source.printId) : undefined;
        const note = e.kind === 'note';
        const hoverSource =
          e.source && onHoverCard ? () => onHoverCard({ card: e.source!, def: view.defs[e.source!.oracleId], art }) : undefined;
        return (
          <motion.li
            key={e.stackId}
            layout
            transition={{ duration: 0.22 }}
            data-hue={e.controller}
            data-stack-id={e.stackId}
            className={[
              'stack__item',
              `stack__item--${e.kind}`,
              e.resolvesNext && view.play !== 'table' ? 'is-next' : '',
              onReorderStack ? 'is-sortable' : '',
              draggingId === e.stackId ? 'is-sorting' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onMouseEnter={hoverSource}
          >
            {onReorderStack ? (
              <span
                className="stack__grip"
                data-no-gesture
                role="button"
                title={tr("Arraste para mudar a ordem na pilha")}
                aria-label={tr("mover {0} na pilha — posição {1}", [e.name, i + 1])}
                onPointerDown={(ev) => startReorder(ev, e.stackId)}
              >
                <Icon icon={GripVertical} size={12} />
                <b>{i + 1}</b>
              </span>
            ) : (
              <span className="stack__pos" aria-label={tr("posição {0}", [e.position])}>
                {e.position}
              </span>
            )}
            <div className="stack__media">
              {e.spell ? (
                // never dimmed: the stack is what you are reading, not one of the options
                <CardBox {...cardProps(e.spell, view, interaction, layoutIdFor(e.spell), onHoverCard, blockDrag, attackDrag, onCardMenu)} dimmed={false} compact />
              ) : (
                <span className="stack__art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
                  <Icon icon={note ? StickyNote : e.kind === 'triggered' ? Zap : Sparkles} size={14} />
                </span>
              )}
            </div>
            <div className="stack__body">
              <div className="stack__meta">
                <span className="stack__kind">{STACK_KIND_LABEL[e.kind]}</span>
                <span className="stack__who">{e.controllerName}</span>
                {/* the hand-played table resolves nothing: the order is only what the table agreed */}
                {e.resolvesNext && view.play !== 'table' && <span className="stack__next">{tr("Resolve primeiro")}</span>}
              </div>
              <div className="stack__title">
                {e.name}
                {!e.scripted && view.play !== 'table' && <em className="stack__paper">{tr("papelão")}</em>}
              </div>
              {e.description && <div className="stack__desc">{e.description}</div>}
              {note && e.source && <div className="stack__desc">{tr("de {0}", [cardName(e.source)])}</div>}
              {(e.targets.length > 0 || e.x > 0) && (
                <div className="stack__targets">
                  <Icon icon={ArrowRight} size={12} />
                  {e.targets.map((t, i) => (
                    <span key={i} className="stack__target" data-hue={t.hue ?? undefined}>
                      {t.label}
                    </span>
                  ))}
                  {e.x > 0 && <span className="stack__x">X = {e.x}</span>}
                </div>
              )}
            </div>
            {onCounterStack && (view.play !== 'table' || e.controller === view.viewer) && (
              <button
                type="button"
                className="btn-icon stack__counter"
                title={note ? tr("Tirar da pilha — nada resolve") : tr("Anular {0} — sai da stack sem resolver", [e.name])}
                aria-label={note ? tr("tirar {0} da pilha", [e.name]) : tr("anular {0}", [e.name])}
                data-tutorial={note ? 'stack-remove' : undefined}
                onClick={() => onCounterStack(e.stackId)}
              >
                <Icon icon={note ? X : Ban} size={14} />
              </button>
            )}
          </motion.li>
        );
      })}
    </ol>
  );
}

/**
 * Untapped mana this seat could tap right now: basic lands and mana dorks
 * alike (ADR-015) — `view.players[seat].manaSources` already applies summoning
 * sickness and the tapped filter, so this only tallies symbols, it does not
 * restate the rule. One source can be worth more than one mana (ADR-022), so
 * the total counts MANA, not permanents.
 */
function availableMana(view: PlayerView, seat: Seat): { pips: [string, number][]; lands: number; creatures: number; total: number } {
  const bySymbol = new Map<string, number>();
  let lands = 0;
  let creatures = 0;
  let total = 0;
  for (const src of view.players[seat]?.manaSources ?? []) {
    if (src.land) lands++;
    if (src.creature) creatures++;
    for (const symbol of manaSourceSymbols(src)) {
      bySymbol.set(symbol, (bySymbol.get(symbol) ?? 0) + 1);
      total++;
    }
  }
  return { pips: [...bySymbol], lands, creatures, total };
}

/** One color of mana: its symbol, and how many when more than one. */
export function ManaOrb({ symbol, n, title }: { symbol: string; n: number; title: string }) {
  return (
    <span className="mana-orb" title={title}>
      <b className={pipClass(symbol)}>{pipGlyph(symbol)}</b>
      {n > 1 && <span className="mana-orb__n">{n}</span>}
    </span>
  );
}

function ManaPips({ pips, float }: { pips: [string, number][]; float: [string, number][] }) {
  return (
    <>
      {pips.map(([symbol, n]) => (
        <ManaOrb key={`s${symbol}`} symbol={symbol} n={n} title={tr("{0} de {1} no campo", [n, symbol === ANY_MANA ? tr("qualquer cor") : symbol])} />
      ))}
      {float.length > 0 && (
        <span className="playerbar__mana-float" title={tr("mana flutuante")}>
          {float.map(([symbol, n]) => (
            <ManaOrb key={`f${symbol}`} symbol={symbol} n={n} title={tr("{0} {1} flutuante", [n, symbol])} />
          ))}
        </span>
      )}
    </>
  );
}

function floatingPips(view: PlayerView, seat: Seat): [string, number][] {
  const mana = manaPoolOf(view, seat);
  return MANA_TYPES.filter((t) => (mana[t] ?? 0) > 0).map((t) => [t, mana[t]!]);
}

/**
 * Commander damage taken, one portrait per commander that dealt it (CR
 * 903.10a): the commander's art ringed in its owner's hue, the damage on top.
 * A commander out of sight borrows its owner's remembered art — only when
 * that owner has one commander, so a partner never wears the other's face.
 */
type CommanderDamageAdjust = (commander: CardId, delta: number, life: boolean) => void;

function CommanderHits({ view, seat, onAdjust }: { view: PlayerView; seat: Seat; onAdjust?: CommanderDamageAdjust }) {
  const plateOf = usePlateOf(view);
  const hits = onAdjust ? commanderDamageRows(view, seat) : commanderDamageTaken(view, seat);
  if (hits.length === 0) return null;
  return (
    <span className="playerbar__hits">
      {hits.map((h) => {
        const o = h.object;
        const single = h.owner !== null && view.players[h.owner]?.commanders.length === 1;
        const art = o ? artCrop(artOf(o.oracleId, o.faceIndex, o.printId)) : single ? plateOf(h.owner!).art : undefined;
        const face = (
          <>
            <i className="cmd-hit__art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
              {art ? null : h.name.replace(/^#/, '').charAt(0)}
            </i>
            <b className="cmd-hit__n">{h.damage}</b>
          </>
        );
        const className = `cmd-hit${h.lethal ? ' is-lethal' : ''}`;
        if (!onAdjust) {
          return (
            <span key={h.cardId} className={className} data-hue={h.owner ?? undefined}
              title={tr("{0} de dano de comandante de {1} — 21 do mesmo comandante é letal", [h.damage, h.name])}>
              {face}
            </span>
          );
        }
        return (
          <CommanderHitAdjuster key={h.cardId} className={className} hue={h.owner} name={h.name} damage={h.damage}
            onApply={(delta, life) => onAdjust(h.cardId, delta, life)}>
            {face}
          </CommanderHitAdjuster>
        );
      })}
    </span>
  );
}

/** Click the portrait: name and total on top, [− n +] below, ☑ descontar da vida [Aplicar ⏎] — type the amount, Enter, done. */
function CommanderHitAdjuster({ className, hue, name, damage, onApply, children }: {
  className: string; hue: Seat | null; name: string; damage: number;
  onApply: (delta: number, life: boolean) => void; children: ReactNode;
}) {
  const pop = usePopover();
  const [amount, setAmount] = useState('1');
  const [life, setLife] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const n = Number.parseInt(amount, 10);
  const valid = Number.isInteger(n) && n !== 0 && damage + n >= 0;
  const step = (by: number) => setAmount(String((Number.isInteger(n) ? n : 0) + by));
  // the bar clips overflow: the panel is fixed, placed under the portrait when it opens
  const [at, setAt] = useState<CSSProperties>({});
  const open = () => {
    const r = pop.ref.current?.getBoundingClientRect();
    if (r) setAt({ '--pop-x': `${Math.round(r.left)}px`, '--pop-y': `${Math.round(r.bottom + 8)}px` } as CSSProperties);
    setAmount('1');
    pop.setOpen(true);
  };
  useEffect(() => { if (pop.open) input.current?.select(); }, [pop.open]);
  const apply = () => { if (!valid) return; onApply(n, life); pop.setOpen(false); };
  return (
    <span className="popover-anchor cmd-hit-anchor" ref={pop.ref} style={at} onClick={(e) => e.stopPropagation()}>
      <span className={className} data-hue={hue ?? undefined} role="button" aria-haspopup="dialog" aria-expanded={pop.open}
        title={tr("{0} de dano de comandante de {1} — clique para ajustar. Ninguém sai da mesa por isso.", [damage, name])}
        onClick={() => (pop.open ? pop.setOpen(false) : open())}>
        {children}
      </span>
      <PopoverPanel pop={pop} className="cmd-damage" label={tr("Dano de comandante de {0}", [name])}>
        <form className="cmd-damage__form" onSubmit={(e) => { e.preventDefault(); apply(); }}>
          <span className="cmd-damage__head">
            <span className="cmd-damage__title">
              <small>{tr("Dano de comandante")}</small>
              <b title={name}>{name}</b>
            </span>
            <label className="cmd-damage__total">
              <small>{tr("Total")}</small>
              <EditableNumber className="editable-number cmd-damage__total-n" value={damage} min={0}
                label={tr("dano total de comandante de {0}", [name])}
                onCommit={(total) => { onApply(total - damage, life); pop.setOpen(false); }} />
            </label>
          </span>
          <span className="cmd-damage__amount">
            <button type="button" aria-label={tr("menos 1")} onClick={() => step(-1)}>−</button>
            <input ref={input} className="cmd-damage__input" inputMode="numeric" aria-label={tr("quanto de dano")}
              value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d-]/g, ''))} />
            <button type="button" aria-label={tr("mais 1")} onClick={() => step(1)}>+</button>
          </span>
          <span className="cmd-damage__foot">
            <label className="cmd-damage__life">
              <input type="checkbox" checked={life} onChange={(e) => setLife(e.target.checked)} />
              {tr("Descontar da vida")}
            </label>
            <button type="submit" className="btn btn--primary" disabled={!valid}>{tr("Aplicar ⏎")}</button>
          </span>
        </form>
      </PopoverPanel>
    </span>
  );
}

/** Someone else reached 0 life, 21 from a commander or 10 poison — the table, not the engine, decides. */
function DangerBadge({ view, seat }: { view: PlayerView; seat: Seat }) {
  if (view.play !== 'table') return null;
  const ds = dangersOf(view, seat);
  if (ds.length === 0) return null;
  const title = dangerTitle(view.players[seat]!.name, ds);
  return (
    <span className="playerbar__danger" role="img" aria-label={title} title={title}>
      <TriangleAlert size={12} strokeWidth={2.4} aria-hidden />
    </span>
  );
}

/** Two cards fanned: the hand, without writing "mão". */
function HandGlyph() {
  return (
    <svg className="playerbar__hand-glyph" viewBox="0 0 20 16" aria-hidden>
      <rect x="2.5" y="2.5" width="8" height="11" rx="1.5" transform="rotate(-14 6.5 8)" />
      <rect x="9" y="2" width="8" height="11" rx="1.5" transform="rotate(10 13 7.5)" />
    </svg>
  );
}

export function PlayerBar({
  view,
  seat,
  side,
  you,
  interaction,
  attackDrag,
  lifeControls,
  lifePreviewStore,
  manaControls,
  onRemoveEmblem,
  onCommanderDamage,
  away,
  onHide,
  seatTools,
  variant,
  commander,
  zoneChips,
  handGhosts,
}: {
  view: PlayerView;
  seat: Seat;
  side: 'top' | 'bottom';
  you?: boolean;
  interaction?: Interaction;
  attackDrag?: AttackDrag | null;
  lifeControls?: () => ReactNode;
  lifePreviewStore: LifePreviewStore;
  manaControls?: ReactNode;
  onRemoveEmblem?: (emblemId: number) => void;
  /** the hand-played table: commander damage this seat took, adjusted by hand */
  onCommanderDamage?: CommanderDamageAdjust;
  away?: boolean;
  /** an eliminated seat: take it off this viewer's table to free the room */
  onHide?: () => void;
  /** your own seat's quick actions at the hand-played table */
  seatTools?: ReactNode;
  /** an opponent's strip (OpponentStrip.tsx): one tight line, and the untapped mana is the land chip's, not the bar's */
  variant?: 'strip';
  /** an opponent's commander (SidebarSeats.tsx), after the name: "Ana · Grist" */
  commander?: ReactNode;
  /** an opponent's piles (SidebarSeats.tsx), right after the hand count */
  zoneChips?: ReactNode;
  /** the hand's card backs, kept mounted under the count so a card leaving the hand still flies from it */
  handGhosts?: ReactNode;
}) {
  const [open, setOpen] = useState<'life' | 'mana' | null>(null);
  const vitalsRef = useRef<HTMLDivElement>(null);
  useDismiss(open ? () => setOpen(null) : null);
  const p = view.players[seat];
  const lifePreview = useLifePreview(lifePreviewStore, seat);
  const z = view.zones[seat];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: globalThis.MouseEvent) => {
      if (vitalsRef.current && !vitalsRef.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  if (!p || !z) return null;
  const active = view.turn.active === seat;
  const strip = variant === 'strip';
  const available = availableMana(view, seat);
  const { lands, creatures } = available;
  const pips = strip ? [] : available.pips;
  const total = strip ? 0 : available.total;
  const monarch = view.designations.monarch === seat;
  const initiative = view.designations.initiative === seat;
  // `mana:*` counters are the hand-played table's pool — shown with the mana, not as marks
  const counters = Object.entries(p.counters).filter(([c, v]) => v > 0 && !c.startsWith('mana:'));
  const emblems = view.emblems.filter((e) => e.controller === seat);
  const players = interaction?.players;
  const attack = interaction?.attack;
  const clickable = players?.choosable.has(seat) ?? false;
  const droppable =
    attack !== undefined &&
    [...attack.canAttack.values()].some((seats) => seats.includes(seat));
  const source = attackDrag?.from ?? attack?.armed ?? null;
  const legalDrop =
    source !== null &&
    attack !== undefined &&
    isLegalAttack(attack.canAttack, attack.planeswalkers, source, { kind: 'player', seat });
  const dropHover = attackDrag?.hoverSeat === seat && legalDrop;
  const targeted = attack !== undefined && [...attack.assignments.values()].includes(seat);
  const float = floatingPips(view, seat);
  const floatTotal = float.reduce((n, [, c]) => n + c, 0);
  const noMana = total === 0 && floatTotal === 0;
  const manaTitle = noMana
    ? tr("sem mana disponível")
    : tr('{0} mana no campo{1} — {2} + {3}', [available.total, floatTotal ? tr(', {0} flutuante', [floatTotal]) : '',
      plural(lands, '{0} terreno', '{0} terrenos'), plural(creatures, '{0} criatura', '{0} criaturas')]);
  const toggle = (which: 'life' | 'mana') => (e: MouseEvent) => {
    e.stopPropagation();
    setOpen((cur) => (cur === which ? null : which));
  };

  return (
    <div
      data-seat={seat}
      className={[
        'playerbar',
        `playerbar--${side}`,
        strip ? 'playerbar--strip' : '',
        p.lost ? 'playerbar--lost' : '',
        active ? 'is-active' : '',
        clickable ? 'is-choosable' : '',
        players?.focused === seat ? 'is-focused' : '',
        droppable ? 'is-droppable' : '',
        dropHover ? 'is-drop-hover' : '',
        targeted ? 'is-attack-target' : '',
        away ? 'is-away' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={clickable ? () => players!.onPlayer(seat) : undefined}
      title={
        clickable
          ? tr("atacar este jogador")
          : droppable
            ? tr("solte aqui para atacar")
            : undefined
      }
    >
      <div className="playerbar__vitals" ref={vitalsRef}>
        <span className={`playerbar__life${open === 'life' ? ' is-open' : ''}`}>
          {lifeControls ? (
            <button
              type="button"
              className="playerbar__crest"
              title={tr("vida — clique para ajustar")}
              aria-expanded={open === 'life'}
              aria-label={tr("vida {0}, ajustar", [lifePreview ?? p.life])}
              onClick={toggle('life')}
            >
              {lifePreview !== null ? lifePreview : <LifeCount value={p.life} />}
            </button>
          ) : (
            <span className="playerbar__crest" title={tr("vida")}>
              <LifeCount value={p.life} />
            </span>
          )}
          {open === 'life' && lifeControls && (
            <span className="playerbar__expand playerbar__expand--life" onClick={(e) => e.stopPropagation()}>
              {lifeControls()}
            </span>
          )}
        </span>

        <span className="playerbar__who">
          <span className="playerbar__name">
            {p.name}
            {you && p.name !== tr("Você") && <em className="playerbar__you">{tr("você")}</em>}
            {!you && <DangerBadge view={view} seat={seat} />}
            {commander}
          </span>
          <span className="playerbar__line">
            <CommanderHits view={view} seat={seat} onAdjust={onCommanderDamage} />

            {(!noMana || manaControls) && (
              <span className={`playerbar__mana${open === 'mana' ? ' is-open' : ''}`}>
                {manaControls ? (
                  <button
                    type="button"
                    className="playerbar__mana-toggle"
                    title={tr("{0} — clique para ajustar", [manaTitle])}
                    aria-expanded={open === 'mana'}
                    aria-label={manaTitle}
                    onClick={toggle('mana')}
                  >
                    {noMana ? <b className="pip pip--ghost">+</b> : <ManaPips pips={pips} float={float} />}
                  </button>
                ) : (
                  <span className="playerbar__mana-read" title={manaTitle}>
                    <ManaPips pips={pips} float={float} />
                  </span>
                )}
                {open === 'mana' && manaControls && (
                  <span className="playerbar__expand playerbar__expand--mana" onClick={(e) => e.stopPropagation()}>
                    {manaControls}
                  </span>
                )}
              </span>
            )}

            {(monarch || initiative || counters.length > 0 || emblems.length > 0) && (
              <span className="playerbar__marks">
                {monarch && (
                  <b className="playerbar__crown" title={tr("monarca: compra um card no começo da própria etapa final")}>
                    <Icon icon={Crown} size={13} />
                  </b>
                )}
                {initiative && (
                  <b className="playerbar__initiative" title={tr("tem a iniciativa")}>
                    <Icon icon={Castle} size={13} />
                  </b>
                )}
                {counters.map(([c, v]) => (
                  <b key={c} className={`playerbar__counter playerbar__counter--${c}`} title={tr("{0} de {1}", [v, COUNTER_LABEL[c] ?? c])}>
                    <Icon icon={PLAYER_COUNTER_ICON[c] ?? Sparkles} size={12} />
                    {v}
                  </b>
                ))}
                {emblems.map((e) => (
                  <EmblemBadge key={e.id} emblem={e} onRemove={onRemoveEmblem} />
                ))}
              </span>
            )}

            <span className="playerbar__hand" title={tr("{0} carta(s) na mão", [p.handSize])} data-zone="hand" data-zone-seat={seat}>
              <HandGlyph />
              <b>{p.handSize}</b>
              {handGhosts}
            </span>
            {zoneChips}
            {seatTools}
          </span>
        </span>
      </div>

      {(away || p.lost) && (
        <span className="playerbar__cues">
          {away && <span className="playerbar__seal playerbar__seal--away">{tr("ausente")}</span>}
          {p.lost && <span className="playerbar__seal playerbar__seal--lost">{tr("Perdeu")}</span>}
          {p.lost && onHide && (
            <button
              type="button"
              className="playerbar__hide"
              title={tr("Tirar {0} da mesa — só na sua tela", [p.name])}
              aria-label={tr("Tirar {0} da mesa — só na sua tela", [p.name])}
              onClick={(e) => {
                e.stopPropagation();
                onHide();
              }}
            >
              <Icon icon={EyeOff} size={12} />
            </button>
          )}
        </span>
      )}
      <PlayerTimers timing={view.timing} seat={seat} name={p.name} />
    </div>
  );
}
