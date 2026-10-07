/**
 * The zones. Everything here renders `view` — the PlayerView of the event being
 * animated — and reports clicks upward; none of it knows a rule.
 *
 * No AnimatePresence on purpose: an exiting card would stay mounted while the
 * card arriving in the next zone mounts, so two elements would hold the same
 * `layoutId` at once and the hand→campo handoff would break. Movement is what
 * matters here, and layoutId already gives it.
 */
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { MANA_TYPES, type CardDefinition, type CardId, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import { ArrowRight, Ban, Crown, Link, RotateCw, Sparkles, X, Zap } from 'lucide-react';
import { CardBox, HiddenBox } from './CardBox';
import { artOf } from '../game/setup';
import { ANY_MANA, COUNTER_LABEL, manaSourceSymbols, pipClass } from './format';
import type { AttackDrag, BlockDrag, Interaction } from './interaction';
import { isLegalAttack } from './attackAssign';
import { Icon } from './Icon';
import { LifeCount } from './LifeCount';
import { PlayerTimers } from './TableTimers';
import { STACK_KIND_LABEL, stackEntries } from './stackView';
import { GROUP_LABEL, GROUP_SINGULAR, layoutRow, splitAttachments, type BoardRow, type BoardSlot, type PermanentGroup } from './boardLayout';
import { applyHandOrder, reorderByPointer } from './handOrder';
import { canSnapAttachment, isDraggableAttachment, type AttachmentDrag } from './attachmentDrag';

/** What's under the mouse right now, for the sidebar inspector (see CardInspector.tsx). */
export interface InspectedCard {
  card: ObjectView;
  def?: CardDefinition;
  art?: string;
  /** a permanent's attachments, for the inspector's list (Table.tsx fills it from the live view) */
  attachments?: InspectedCard[];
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
  attachmentDrag?: AttachmentDrag | null;
  attachmentEnabled?: boolean;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
  onOpenZone?: (seat: Seat, zone: 'graveyard' | 'exile') => void;
  onCounterStack?: (stackId: number) => void;
  /** cards ctrl/cmd-clicked into the current batch selection (BatchMenu.tsx) */
  batchSelect?: Set<ObjectId>;
  onToggleBatch?: (objectId: ObjectId) => void;
}

function cardProps(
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
  const batchable = !!onToggleBatch && card.zone !== 'stack';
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

/** "criaturas viradas", "terrenos virados" */
const FEMININE: ReadonlySet<PermanentGroup> = new Set(['creature', 'battle']);

function groupTitle(id: PermanentGroup, count: number, tapped: number): string {
  const label = count === 1 ? GROUP_SINGULAR[id] : GROUP_LABEL[id].toLowerCase();
  if (tapped === 0) return `${count} ${label}`;
  const word = (stem: string, n: number) => `${n} ${stem}${FEMININE.has(id) ? 'a' : 'o'}${n === 1 ? '' : 's'}`;
  return `${count} ${label} — ${word('virad', tapped)}, ${word('desvirad', count - tapped)}`;
}

/**
 * One battlefield row of one seat, organized by boardLayout.ts: named sections,
 * identical copies piled, attachments peeking out behind their host. Each card
 * is still its own CardBox with its own `layoutId` and `data-object-id`, so
 * the hand→campo flight, combat arrows, anchored prompts and the marquee find
 * it exactly as before.
 *
 * The row's metrics go to CSS as `--n` (card widths), `--gutter` (px of gaps)
 * and `--stackh` (tallest host + attachments, in card heights): the focused
 * vista (styles.css) sizes cards to fit the row with them. No effect on the
 * classic table, which scrolls sideways instead.
 */
export function Battlefield({
  row,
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
}: Omit<ZoneProps, 'hiddenLayoutId'> & { row: BoardRow }) {
  const { groups, metrics } = layoutRow(view, seat, row);
  // No card of this row on the board: the section does not exist, so it cannot
  // reserve a band. The seat only keeps hand, lands and non-land permanents.
  if (groups.length === 0) return null;
  // creatures and support share a band at one size; only the land row is smaller
  const compact = row === 'back';
  const source = attachmentDrag ? view.battlefield.find((o) => o.objectId === attachmentDrag.from) : undefined;
  const props = (o: ObjectView) => ({
    ...cardProps(o, view, interaction, layoutIdFor(o), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch),
    ...(attachmentEnabled ? {
      grabbable: isDraggableAttachment(o),
      droppable: !!source && canSnapAttachment(source, o, view.battlefield),
      dropHover: attachmentDrag?.hover === o.objectId,
      dragging: attachmentDrag?.from === o.objectId,
      attachmentDragging: attachmentDrag?.from === o.objectId,
      ...(source && (source.objectId === o.objectId || canSnapAttachment(source, o, view.battlefield)) ? { dimmed: false } : {}),
    } : {}),
  });
  // A pile opens up while a decision offers any copy in it (a target, a cost,
  // a payment), so it is never aimed at through a sliver. Not for `reservable`:
  // every untapped mana source is one at your priority, and your lands would
  // never pile — reserving is a side click the visible strip already takes.
  const live = (o: ObjectView) => !!attachmentDrag || interaction.choosable.has(o.objectId) || !!batchSelect?.has(o.objectId);
  // A live attachment always takes one of the shown strips; the stack opens
  // only when more are live than fit (several equips at your priority, a drag),
  // so a tucked one is never the thing to aim at. Tucked cards stay mounted
  // behind the strips: their layoutId flights, arrows and anchored prompts
  // still find them.
  const stack = (slot: BoardSlot) => {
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
    return (
      <div key={slot.host.objectId} className="card-stack" style={{ '--peek': open ? slot.openPeek : slot.peek } as CSSProperties}>
        {open ? (
          slot.attached.map(box)
        ) : (
          <>
            <div className="card-stack__tucked">{tucked.map(box)}</div>
            {shown.map(box)}
            <span
              className="card-stack__more"
              title={`mais ${tucked.length} anexo${tucked.length === 1 ? '' : 's'}: ${tucked.map((a) => a.name).join(', ')}`}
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
    <div
      className={`row row--board row--${row}`}
      style={{ '--n': metrics.n, '--gutter': `${metrics.gutter}px`, '--stackh': metrics.stackh } as CSSProperties}
    >
      {groups.map((g) => (
        <section key={g.id} className={`board-group board-group--${g.id}`} aria-label={g.label}>
          <header className="board-group__head" title={groupTitle(g.id, g.count, g.tapped)}>
            <span className="board-group__label">{g.label}</span>
            <b className="board-group__count">{g.count}</b>
            {g.tapped > 0 && (
              <span className="board-group__tapped">
                <Icon icon={RotateCw} size={9} />
                {g.tapped}
              </span>
            )}
          </header>
          <div className="board-group__cards">
            {g.piles.map((p) =>
              p.slots.length === 1 ? (
                stack(p.slots[0]!)
              ) : (
                <div
                  key={p.key}
                  className={`card-pile${p.slots.some((s) => live(s.host)) ? ' is-spread' : ''}`}
                  title={`${p.slots.length}× ${p.slots[0]!.host.name}`}
                >
                  {p.slots.map(stack)}
                  <span className="card-pile__count">×{p.slots.length}</span>
                </div>
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Top of the pile (most recently buried) + how many are under it — not the full stack of cards. */
export function Graveyard({ view, seat, interaction, layoutIdFor, onHoverCard, blockDrag, attackDrag, onCardMenu, onOpenZone, batchSelect, onToggleBatch }: Omit<ZoneProps, 'hiddenLayoutId'>) {
  const pile = view.zones[seat]?.graveyard ?? [];
  const top = pile[pile.length - 1];
  if (!top) {
    return (
      <span className="asidezone__empty asidezone__empty--hit" onClick={() => onOpenZone?.(seat, 'graveyard')}>
        vazio
      </span>
    );
  }
  return (
    <div className="asidezone__hit" onClick={() => onOpenZone?.(seat, 'graveyard')}>
      <CardBox {...cardProps(top, view, interaction, layoutIdFor(top), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch)} compact badge={pile.length} />
    </div>
  );
}

export function Command({ view, seat, interaction, layoutIdFor, onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch }: Omit<ZoneProps, 'hiddenLayoutId'>) {
  const cmd = view.zones[seat]?.command ?? [];
  if (cmd.length === 0) return <span className="asidezone__empty">em jogo</span>;
  return (
    <>
      {cmd.map((c) => (
        <CardBox key={c.objectId} {...cardProps(c, view, interaction, layoutIdFor(c), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch)} compact />
      ))}
    </>
  );
}

export function Hand({ view, seat, interaction, layoutIdFor, hiddenLayoutId, onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch }: ZoneProps) {
  const raw = view.zones[seat]?.hand ?? [];
  const sortable = view.viewer === seat && raw.length > 1 && raw.every((c) => !('hidden' in c));
  const rowRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: ObjectId; x: number; y: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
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

  const onPointerDown = (e: ReactPointerEvent, id: ObjectId) => {
    if (!sortable || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    drag.current = { id, x: e.clientX, y: e.clientY, active: false };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
      d.active = true;
      setSortingId(d.id);
      // Capturing on pointerdown retargets the click onto the row, so a tap
      // never reaches the card. Capture only once it is actually a reorder.
      rowRef.current?.setPointerCapture(e.pointerId);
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
      suppressClick.current = true;
      setSaved(visualRef.current);
    }
    setPreview(null);
    setSortingId(null);
  };

  return (
    <div
      ref={rowRef}
      className="row row--hand"
      style={{ '--n': Math.max(1, hand.length) } as CSSProperties}
      onPointerMove={sortable ? onPointerMove : undefined}
      onPointerUp={sortable ? () => finishDrag(true) : undefined}
      onPointerCancel={sortable ? () => finishDrag(false) : undefined}
      onClickCapture={
        sortable
          ? (e) => {
              if (!suppressClick.current) return;
              suppressClick.current = false;
              e.preventDefault();
              e.stopPropagation();
            }
          : undefined
      }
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
      {hand.length === 0 && <span className="row__empty">mão vazia</span>}
    </div>
  );
}

/**
 * The stack, top first (stackView.ts): the item that resolves next is the big
 * row, the rest are numbered below it. Each row carries its controller's hue,
 * what kind of thing it is and what it points at. A spell is its own card
 * (same `layoutId` as in hand, so casting flies it here, and the
 * `data-object-id` an anchored prompt looks for); an ability shows its
 * source's art.
 */
export function Stack({ view, interaction, layoutIdFor, onHoverCard, blockDrag, attackDrag, onCardMenu, onCounterStack }: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'>) {
  const entries = stackEntries(view);
  if (entries.length === 0) return <p className="stack stack--empty">Nada na stack</p>;
  return (
    <ol className="stack">
      {entries.map((e) => {
        const art = e.source ? artOf(e.source.oracleId, e.source.faceIndex, e.source.printId) : undefined;
        const hoverSource =
          e.source && onHoverCard ? () => onHoverCard({ card: e.source!, def: view.defs[e.source!.oracleId], art }) : undefined;
        return (
          <motion.li
            key={e.stackId}
            layout
            transition={{ duration: 0.22 }}
            data-hue={e.controller}
            className={['stack__item', `stack__item--${e.kind}`, e.resolvesNext ? 'is-next' : ''].filter(Boolean).join(' ')}
            onMouseEnter={hoverSource}
          >
            <span className="stack__pos" aria-label={`posição ${e.position}`}>
              {e.position}
            </span>
            <div className="stack__media">
              {e.spell ? (
                // never dimmed: the stack is what you are reading, not one of the options
                <CardBox {...cardProps(e.spell, view, interaction, layoutIdFor(e.spell), onHoverCard, blockDrag, attackDrag, onCardMenu)} dimmed={false} compact />
              ) : (
                <span className="stack__art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
                  <Icon icon={e.kind === 'triggered' ? Zap : Sparkles} size={14} />
                </span>
              )}
            </div>
            <div className="stack__body">
              <div className="stack__meta">
                <span className="stack__kind">{STACK_KIND_LABEL[e.kind]}</span>
                <span className="stack__who">{e.controllerName}</span>
                {e.resolvesNext && <span className="stack__next">Resolve primeiro</span>}
              </div>
              <div className="stack__title">
                {e.name}
                {!e.scripted && <em className="stack__paper">papelão</em>}
              </div>
              {e.description && <div className="stack__desc">{e.description}</div>}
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
            {onCounterStack && (
              <button
                type="button"
                className="btn-icon stack__counter"
                title={`Anular ${e.name} — sai da stack sem resolver`}
                aria-label={`anular ${e.name}`}
                onClick={() => onCounterStack(e.stackId)}
              >
                <Icon icon={Ban} size={14} />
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

function ManaPips({
  pips,
  float,
  total,
}: {
  pips: [string, number][];
  float: [string, number][];
  total: number;
}) {
  return (
    <>
      <em className="playerbar__mana-label">mana</em>
      {total === 0 && float.length === 0 ? (
        <em className="playerbar__nomana">—</em>
      ) : (
        pips.map(([symbol, n]) => (
          <b key={`s${symbol}`} className={pipClass(symbol)} title={`${n} de ${symbol === ANY_MANA ? 'qualquer cor' : symbol} no campo`}>
            {n}
          </b>
        ))
      )}
      {float.length > 0 && (
        <span className="playerbar__mana-float" title="mana flutuante">
          {float.map(([symbol, n]) => (
            <b key={`f${symbol}`} className={pipClass(symbol)} title={`${n} ${symbol} flutuante`}>
              {n}
            </b>
          ))}
        </span>
      )}
    </>
  );
}

function floatingPips(view: PlayerView, seat: Seat): [string, number][] {
  const mana = view.players[seat]?.mana ?? {};
  return MANA_TYPES.filter((t) => (mana[t] ?? 0) > 0).map((t) => [t, mana[t]!]);
}

/**
 * Commander damage is per COMMANDER, not per player (CR 903.10a), so the bar
 * names the commander that dealt it. A `CardId` outlives every zone change, so
 * the name is looked up wherever that card is right now.
 */
function commanderDamage(view: PlayerView, seat: Seat): { cardId: CardId; name: string; damage: number }[] {
  const p = view.players[seat];
  if (!p) return [];
  const named = (cardId: CardId) => {
    const everywhere = [
      ...view.battlefield,
      ...view.zones.flatMap((z) => [...z.command, ...z.graveyard, ...z.exile.filter((c): c is ObjectView => !('hidden' in c))]),
    ];
    return everywhere.find((o) => o.cardId === cardId)?.name ?? `#${cardId}`;
  };
  return Object.entries(p.commanderDamage)
    .map(([cardId, damage]) => ({ cardId: Number(cardId), name: named(Number(cardId)), damage }))
    .filter((e) => e.damage > 0)
    .sort((a, b) => b.damage - a.damage);
}

export function PlayerBar({
  view,
  seat,
  side,
  you,
  interaction,
  attackDrag,
  lifeControls,
  manaControls,
  onOpenExile,
  onOpenGraveyard,
  onRemoveEmblem,
  shuffling,
  onFocusSeat,
  focused,
  cue,
  away,
}: {
  view: PlayerView;
  seat: Seat;
  side: 'top' | 'bottom';
  you?: boolean;
  interaction?: Interaction;
  attackDrag?: AttackDrag | null;
  lifeControls?: ReactNode;
  manaControls?: ReactNode;
  onOpenExile?: () => void;
  onOpenGraveyard?: () => void;
  onRemoveEmblem?: (emblemId: number) => void;
  /** the library is being shuffled right now: the event being animated */
  shuffling?: boolean;
  /** click the bar to focus this seat's board (vista) when not picking an attack target */
  onFocusSeat?: (seat: Seat) => void;
  /** this seat's board is the one in focus: clicking the bar goes back to the table */
  focused?: boolean;
  /** settled (or upcoming) decision cue — not `view.turn.priority`, which flickers */
  cue?: 'priority' | 'yours' | null;
  away?: boolean;
}) {
  const [open, setOpen] = useState<'life' | 'mana' | null>(null);
  const vitalsRef = useRef<HTMLDivElement>(null);
  const p = view.players[seat];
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
  const { pips, lands, creatures, total } = availableMana(view, seat);
  const cmdDamage = commanderDamage(view, seat);
  const monarch = view.designations.monarch === seat;
  const initiative = view.designations.initiative === seat;
  const counters = Object.entries(p.counters).filter(([, v]) => v > 0);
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
  const focusable = !!onFocusSeat && !clickable;
  const float = floatingPips(view, seat);
  const floatTotal = float.reduce((n, [, c]) => n + c, 0);
  const manaTitle = `${total} mana no campo${floatTotal ? `, ${floatTotal} flutuante` : ''} — ${lands} terreno(s) + ${creatures} criatura(s)`;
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
        p.lost ? 'playerbar--lost' : '',
        active ? 'is-active' : '',
        clickable ? 'is-choosable' : '',
        focusable ? 'is-focusable' : '',
        players?.focused === seat ? 'is-focused' : '',
        droppable ? 'is-droppable' : '',
        dropHover ? 'is-drop-hover' : '',
        targeted ? 'is-attack-target' : '',
        away ? 'is-away' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={
        clickable
          ? () => players!.onPlayer(seat)
          : focusable
            ? () => onFocusSeat!(seat)
            : undefined
      }
      title={
        clickable
          ? 'atacar este jogador'
          : droppable
            ? 'solte aqui para atacar'
            : focusable
              ? focused
                ? 'voltar à mesa (Esc)'
                : you
                  ? 'focar: só eu'
                  : `focar ${p.name}`
              : undefined
      }
    >
      <span className="playerbar__name">
        {p.name}
        {you && p.name !== 'Você' && <em className="playerbar__you">Você</em>}
      </span>

      <div className="playerbar__vitals" ref={vitalsRef}>
        <span className={`playerbar__life${open === 'life' ? ' is-open' : ''}`} title="vida">
          {lifeControls ? (
            <button
              type="button"
              className="playerbar__life-toggle"
              aria-expanded={open === 'life'}
              aria-label={`vida ${p.life}, ajustar`}
              onClick={toggle('life')}
            >
              <LifeCount value={p.life} />
            </button>
          ) : (
            <span className="playerbar__life-value">
              <LifeCount value={p.life} />
            </span>
          )}
          {open === 'life' && lifeControls && (
            <span className="playerbar__expand playerbar__expand--life" onClick={(e) => e.stopPropagation()}>
              {lifeControls}
            </span>
          )}
        </span>

        <span className={`playerbar__mana${open === 'mana' ? ' is-open' : ''}`}>
          {manaControls ? (
            <button
              type="button"
              className="playerbar__mana-toggle"
              title={manaTitle}
              aria-expanded={open === 'mana'}
              aria-label={manaTitle}
              onClick={toggle('mana')}
            >
              <ManaPips pips={pips} float={float} total={total} />
            </button>
          ) : (
            <span className="playerbar__mana-read" title={manaTitle}>
              <ManaPips pips={pips} float={float} total={total} />
            </span>
          )}
          {open === 'mana' && manaControls && (
            <span className="playerbar__expand playerbar__expand--mana" onClick={(e) => e.stopPropagation()}>
              {manaControls}
            </span>
          )}
        </span>
      </div>

      {(monarch || initiative || counters.length > 0 || emblems.length > 0) && (
        <span className="playerbar__marks">
          {monarch && (
            <b className="playerbar__crown" title="monarca: compra um card no começo da própria etapa final">
              <Icon icon={Crown} size={13} />
            </b>
          )}
          {initiative && (
            <b className="playerbar__initiative" title="tem a iniciativa">
              iniciativa
            </b>
          )}
          {counters.map(([c, v]) => (
            <b key={c} className={`playerbar__counter playerbar__counter--${c}`} title={COUNTER_LABEL[c] ?? c}>
              {COUNTER_LABEL[c] ?? c} {v}
            </b>
          ))}
          {emblems.map((e) => (
            <b key={e.id} className="playerbar__emblem" title={e.text || e.name}>
              emblema {e.name}
              {onRemoveEmblem && (
                <button type="button" onClick={(ev) => (ev.stopPropagation(), onRemoveEmblem(e.id))} title="remover emblema">
                  <Icon icon={X} size={11} />
                </button>
              )}
            </b>
          ))}
        </span>
      )}

      {cmdDamage.length > 0 && (
        <span className="playerbar__cmd" title="dano de comandante recebido (21 é letal — CR 903.10a)">
          {cmdDamage.map((c) => (
            <b key={c.cardId} className={c.damage >= 21 ? 'is-lethal' : ''} title={`${c.damage} de ${c.name}`}>
              {c.name.split(/[ ,]/)[0]} {c.damage}
            </b>
          ))}
        </span>
      )}

      <span className="playerbar__zones">
        <b title="cartas na mão">{p.handSize}</b> mão
        <b title="cartas na biblioteca" className={shuffling ? 'is-shuffling' : undefined}>
          {p.librarySize}
        </b>{' '}
        bib
        {z.graveyard.length > 0 && (
          <button
            type="button"
            className="playerbar__zone-btn"
            title="cemitério"
            onClick={(e) => {
              e.stopPropagation();
              onOpenGraveyard?.();
            }}
          >
            <b>{z.graveyard.length}</b> cem
          </button>
        )}
        {z.exile.length > 0 && (
          <button
            type="button"
            className="playerbar__zone-btn"
            title="exílio"
            onClick={(e) => {
              e.stopPropagation();
              onOpenExile?.();
            }}
          >
            <b>{z.exile.length}</b> exí
          </button>
        )}
        {z.command.length > 0 && (
          <span title={z.command.map((c) => c.name).join(', ')}>
            <b>{z.command.length}</b> cmd
          </span>
        )}
      </span>

      <span className="playerbar__cues">
        {away && <span className="playerbar__away">ausente</span>}
        {active && !cue && <span className="playerbar__turn">{you ? 'Seu turno' : 'Turno dele'}</span>}
      </span>
      {p.lost && <span className="playerbar__lost">Perdeu</span>}
      <PlayerTimers timing={view.timing} seat={seat} name={p.name} />
    </div>
  );
}
