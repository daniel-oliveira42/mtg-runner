import { tr } from '../i18n';
import { cardName } from './cardFaces';
import { useConfirmation } from './Confirmation';
import { errorMessage } from '../i18n/errors';
/**
 * Layout: "your field + strips" (polimento §4.1). Every opponent is one strip
 * across the top, in turn order after you (OpponentStrip.tsx): the seat bar
 * with their commander and piles, a line of creatures and planeswalkers, and
 * chips for artifacts, enchantments and lands. Your board takes the rest of
 * the body: your bar, your permanents sized to the height left, your lands,
 * and your hand at a fixed height on the bottom edge, always whole
 * (styles.css, `.seats--strips > .seat--you`). The count of strips comes
 * from the VIEW's player count, so a two-seat table gets one wide strip. The automated table uses the same
 * layout (D1). The classic table (a setting picked in Vista) keeps every
 * seat, you included, as one equal-size quadrant of a grid (ADR-023), each
 * with its whole board; the opponents' piles stay in their seat bars.
 *
 * The sidebar (240px up to 1440px wide, 300px past that), below the card
 * inspector (which keeps most of the height): your commander as a whole
 * card with its tax (SidebarSeats.tsx) — the
 * opponents' commanders, graveyards and exiles are on their strips — and
 * "Em vigor" folded into a bar at the foot (ActiveEffects.tsx). Alt zoom
 * still reads any card. The sidebar offers detach buttons on attachments;
 * other card gestures live in its right-click menu (CardMenu.tsx), and the
 * table-wide kit is the ⚡ modal.
 * Nothing covers your hand: the docks (selection, arrows, the stack, whose
 * panel opens by itself when something is cast — StackDock.tsx), the notices
 * and the banners float together in the top right corner of your field
 * (fieldCorner.ts). The Relato button in the top bar opens the live facts
 * and recent turn recaps, with the full session history as the panel's last
 * entry — nothing of the history lives in the sidebar.
 *
 * Holding Alt over any card blows it up over the table (CardZoom.tsx). Focusing
 * your own seat (vista, key 1) hands your whole board the whole body; focusing
 * an opponent (keys 2–4, vistaKeys.ts) gives that opponent's board the whole
 * body, including their own bar and visible hand information.
 * styles.css scales the focused cards to the room they have.
 *
 * Zones are labelled and a pending decision of yours always lands somewhere
 * that isn't the bottom of the screen (promptPlacement.ts): floating next to
 * the card it's about (PromptPanel.tsx/promptAnchor.ts), in the topbar's
 * "Sua vez" dock for combat confirmation and the rare priority leftover
 * (PromptDock.tsx — a highlighted land in hand does not pop it), as a
 * full-screen card sheet for looking through a library (LibraryOverlays.tsx),
 * or as a centered modal for anything else (PromptModal.tsx). All of them but
 * the sheets render the same DecisionCard.tsx — with your own seat bar
 * glowing too, the table should never leave you wondering what it wants from
 * you.
 *
 * The topbar is one fixed-height row across the whole width (turn and phase
 * strip, what the table waits on, your controls); its menus are popovers
 * (Popover.tsx) and Escape closes the newest open layer (useDismiss.ts).
 * Under 1200px the sidebar becomes a drawer over the board.
 */
import { HorizontalScroll } from './HorizontalScroll';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { isFullDecision, type CardId, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Table as TableModel } from '../game/useTable';
import { LibraryAccess } from './LibraryAccess';
import { canLookLibrary, canLookOtherLibrary, othersLooking, type LibraryLook } from './manualLibrary';
import {
  Battlefield,
  BattlefieldField,
  Hand,
  PlayerBar,
  type InspectedCard,
  type ZoneProps,
} from './Board';
import { GROUP_GAP, attachmentsOf, layoutRow } from './boardLayout';
import { pruneApart, usePileApart } from './pileApart';
import { AttackArrows, CombatArrows, DeclaredCombatArrows, useAttackPointer, useBlockPointer } from './CombatArrows';
import { NO_INTERACTION, type AttackDrag, type BlockDrag, type Interaction } from './interaction';
import { CardInspector } from './CardInspector';
import { CardZoom, useAltZoom } from './CardZoom';
import { StackDockButton, StackDockPanel, useStackDock } from './StackDock';
import { useFieldCorner } from './fieldCorner';
import { ActiveEffects } from './ActiveEffects';
import { OpponentCommander, OpponentZoneChips, SeatsAccordion, YourCommand } from './SidebarSeats';
import { HandGhosts, OpponentStrip } from './OpponentStrip';
import type { FactCard } from '../game/narrative';
import { HistorySheet, inspectedFromFact } from './EventLog';
import { RevealSheet } from './RevealSheet';
import { RulesHintPill } from './RulesHint';
import { revealCardCount, revealMoments } from './revealLog';
import { PhaseBar, TableStepBar } from './PhaseBar';
import { TurnCounter } from './TurnCounter';
import { TableDuration } from './TableTimers';
import { PromptPanel } from './PromptPanel';
import { UndoBanners } from './UndoBanners';
import { RestartBanners } from './RestartBanners';
import { PromptDock } from './PromptDock';
import { PromptModal } from './PromptModal';
import { PromptPill } from './PromptPill';
import { placementFor } from './promptPlacement';
import { lifeButtons, manaButtons } from './CardActions';
import { CardMenu, canOpenCardMenu, menuCard, type CardMenuAt } from './CardMenu';
import { handlesCard } from './ownSide';
import { expandMacro, getKeyPrefs } from '../game/keyPrefs';
import type { TokenDialogOpen } from './TokenDialog';
import { BatchDock, BatchMenu, type BatchMenuAt } from './BatchMenu';
import { ZoneOverlay, type PileZone } from './ZoneOverlay';
import { GameOver, useNextGame } from './GameOver';
import { artOf } from '../game/setup';
import { classicSeatGrid, tableSeatLayout } from '../game/seatOrder';
import { FirstPlayerPanel } from './FirstPlayerPanel';
import { OpeningHand } from './OpeningHand';
import { priorityCue } from './format';
import type { TableVista } from './Controls';
import { useMarqueeSelect } from './useMarqueeSelect';
import { useShortcuts } from './useShortcuts';
import { useCardKeys } from './useCardKeys';
import { vistaForKey } from './vistaKeys';
import { getSettings, subscribeSettings } from '../game/settings';
import { ImpactLayer } from './ImpactLayer';
import { PingLayer } from './PingLayer';
import { usePing } from './usePing';
import { LoadingScreen } from './frontdoor/LoadingScreen';
import { MatchIntro } from './frontdoor/MatchIntro';
import { SeatPlates, useSeatPlates } from './frontdoor/seatPlate';
import { PhaseSting } from './PhaseSting';
import { useDismiss } from './useDismiss';
import { useFx } from './frontdoor/useFx';
import { LiveNarrative } from './LiveNarrative';
import { visibleObjects } from '../game/narrative';
import { createPortal } from 'react-dom';
import { useAttachmentPointer } from './useAttachmentPointer';
import { PlayModeContext } from './playMode';
import { useTableGestures } from './useTableGestures';
import { MarksDock, TableDragLayer, TableMarkArrows } from './TableDragLayer';
import { batchOutcome, selectionMenu } from './tableGestures';
import { isDraggableAttachment, type AttachmentDrag } from './attachmentDrag';
import { BookOpen, Eye, Play, RotateCcw } from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { DieStage } from './dice/DieStage';
import type { DieSides } from './dice/dieLabels';
import { Icon } from './Icon';
import { AwayFor } from './AwayFor';
import { DangerBanner } from './DangerBanner';
import { CommanderReturnBanner } from './CommanderReturnBanner';

const noop = () => {};

export interface TableProps {
  table: TableModel;
  interaction?: Interaction;
  prompt?: ReactNode;
  /** true when the prompt is a decision of yours, not a "waiting…" line */
  yourMove?: boolean;
  /** PromptDock auto-opens only when clicking the board is not enough */
  dockStartsOpen?: boolean;
  controls?: ReactNode;
  aside?: ReactNode;
  asideOpen?: boolean;
  /** narrow window: the sidebar slides over the board instead of taking a column (Escape closes it) */
  asideDrawer?: boolean;
  onCloseAside?: () => void;
  vista?: TableVista;
  onVista?: (v: TableVista) => void;
  /** Opens the feedback modal with the banner error pre-filled. */
  onReportError?: (message: string) => void;
  onToggleManual?: () => void;
  /** N: the token window (TokenDialog.tsx) */
  onToggleTokens?: () => void;
  /** a card's "Criar ficha…" */
  onOpenTokens?: (open: TokenDialogOpen) => void;
  /** counter kinds the card menus suggest (deckTokens.ts) */
  counterSuggestions?: readonly string[];
  onToggleHelp?: () => void;
  /** Leave boot / cancel before the first view arrives — returns to the lobby. */
  onLeave?: () => void;
  /** Restart the table (solo = new seed; network = host-wide). */
  onRestart?: () => void;
  /** Online, once the game is over: the room goes back to its waiting room (polimento 1.10); resolves to an error to show, or null */
  onNextGame?: () => Promise<string | null>;
  inspected: InspectedCard | null;
  /** Purely visual — not a game decision. Also fed by prompt overlays (LibraryOverlays.tsx) via usePrompt. */
  onHoverCard: (info: InspectedCard) => void;
  /** your commander's illustration for the loading screen, when known before the first view (solo) */
  bootArt?: string;
  /** Practice begins immediately, without the versus presentation. */
  skipIntro?: boolean;
}

export function Table({
  table,
  interaction = NO_INTERACTION,
  prompt,
  yourMove,
  dockStartsOpen = false,
  controls,
  aside,
  asideOpen = true,
  asideDrawer = false,
  onCloseAside,
  vista = { kind: 'mesa' },
  onVista,
  onReportError,
  onToggleManual,
  onToggleTokens,
  onOpenTokens,
  counterSuggestions,
  onToggleHelp,
  onLeave,
  onRestart,
  onNextGame,
  inspected,
  onHoverCard: setInspected,
  bootArt,
  skipIntro = false,
}: TableProps) {
  const confirm = useConfirmation();
  const {
    snapshot,
    cardLayoutId,
    hiddenLayoutId,
    narrative,
    dismissAway,
    log,
    error,
    youSeat,
    mode,
    connected,
    disconnectReason,
    retrying,
    reconnectAttempt,
    maxReconnectAttempts,
    awaySeats,
  } = table;
  const view = snapshot.view;
  const openingEpoch = useRef<number | null>(null);
  if (!view || view.turn.number !== 0 || view.over) openingEpoch.current = null;
  else if (view.zones.some((z) => z.hand.length > 0)) openingEpoch.current = snapshot.epoch;
  const [historyOpen, setHistoryOpen] = useState(false);
  /** whose library the chip's controls are open on: yours, or another player's at the table */
  const [libraryAccess, setLibraryAccess] = useState<Seat | null>(null);
  const libraryAvailable = !!view && canLookLibrary(view, youSeat, connected);
  const libraryAccessOpen = !!view && libraryAccess !== null &&
    (libraryAccess === youSeat ? libraryAvailable : canLookOtherLibrary(view, youSeat, libraryAccess, connected));
  useEffect(() => {
    if (!libraryAccessOpen) setLibraryAccess(null);
  }, [libraryAccessOpen]);
  const [revealsOpen, setRevealsOpen] = useState(false);
  const revealCount = useMemo(() => revealCardCount(revealMoments(narrative)), [narrative]);
  const [blockDrag, setBlockDrag] = useState<BlockDrag | null>(null);
  const [attackDrag, setAttackDrag] = useState<AttackDrag | null>(null);
  const [menu, setMenu] = useState<CardMenuAt | null>(null);
  const [batchSelect, setBatchSelect] = useState<Set<ObjectId>>(new Set());
  const [batchMenuAt, setBatchMenuAt] = useState<BatchMenuAt | null>(null);
  const [pile, setPile] = useState<{ seat: Seat; zone: PileZone } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onBlockDrag = useCallback((d: BlockDrag | null) => setBlockDrag(d), []);
  const onAttackDrag = useCallback((d: AttackDrag | null) => setAttackDrag(d), []);
  const { onPointerDown: onBlockPointerDown } = useBlockPointer(bodyRef, interaction.block, onBlockDrag);
  const { onPointerDown: onAttackPointerDown } = useAttackPointer(bodyRef, interaction.attack, onAttackDrag);
  const attachmentDecision = snapshot.pending ?? snapshot.nextPending;
  // the hand-played table drags Equipment through its own gestures (useTableGestures.ts)
  const attachmentEnabled = !!view?.players[youSeat]?.manualAllowed && !view.over && view.play !== 'table' && !interaction.attack && !interaction.block &&
    (!interaction.dim || attachmentDecision?.kind === 'priority');
  const { attachmentDrag, onAttachmentPointerDown } = useAttachmentPointer(bodyRef, view, attachmentEnabled,
    (objectId, to) => table.act({ type: 'manual.attach', seat: youSeat, objectId, to }));
  const zoom = useAltZoom();
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeBatchMenu = useCallback(() => setBatchMenuAt(null), []);
  const clearBatchSelect = useCallback(() => setBatchSelect(new Set()), []);
  const returnCommander = useCallback((cardId: CardId) => table.act({ type: 'manual.returnCommander', seat: youSeat, cardId }), [table, youSeat]);
  const toggleBatch = useCallback((objectId: ObjectId) => {
    setBatchSelect((prev) => {
      const next = new Set(prev);
      if (next.has(objectId)) next.delete(objectId);
      else next.add(objectId);
      return next;
    });
  }, []);
  // a pile goes in whole, or out whole once all of it is in
  const toggleBatchMany = useCallback((objectIds: ObjectId[]) => {
    setBatchSelect((prev) => {
      const next = new Set(prev);
      const all = objectIds.every((id) => next.has(id));
      for (const id of objectIds) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, []);
  const marqueeEnabled = !!view?.players[youSeat]?.manualAllowed && !interaction.attack && !interaction.block;
  // The hand-played table's gestures: never in the pregame, after the end, while
  // disconnected, or while your own library session is open over the table.
  const gesturesOn =
    !!view && view.play === 'table' && !!view.players[youSeat]?.manualAllowed && !view.over && view.turn.number > 0 && connected &&
    attachmentDecision?.seat !== youSeat;
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  const gestures = useTableGestures({
    containerRef: bodyRef,
    view,
    you: youSeat,
    enabled: gesturesOn,
    selection: batchSelect,
    act: table.act,
    notify: setNotice,
  });
  // what the host did with a batch or an arrow of yours that it could not take whole
  const event = snapshot.event;
  useEffect(() => {
    if (event?.type === 'cardsMovedBatch' && event.seat === youSeat) {
      const line = batchOutcome(event);
      if (line) setNotice(line);
    }
    if (event?.type === 'marksAdded' && event.by === youSeat && event.skipped?.length) {
      setNotice(tr("{0} permanente{1} já tinha saído do campo", [event.skipped.length, event.skipped.length === 1 ? '' : 's']));
    }
  }, [event, youSeat]);
  // at the hand-played table a lasso picks up only your own cards: another seat's have nothing to do in bulk
  const marqueeView = useRef(view);
  marqueeView.current = view;
  const setOwnBatchSelect = useCallback((next: Set<ObjectId> | ((prev: Set<ObjectId>) => Set<ObjectId>)) =>
    setBatchSelect((prev) => {
      const picked = typeof next === 'function' ? next(prev) : next;
      const v = marqueeView.current;
      if (!v) return picked;
      return new Set([...picked].filter((id) => {
        const c = menuCard(v, id);
        return !c || handlesCard(v, youSeat, c);
      }));
    }), [youSeat]);
  const { onPointerDown: onMarqueePointerDown, marqueeRect } = useMarqueeSelect(
    bodyRef,
    marqueeEnabled,
    setOwnBatchSelect,
    clearBatchSelect,
  );
  // C / X: your graveyard / exile; with a pile open, the other key switches zone
  // on the same seat and the same key closes it
  const togglePile = useCallback(
    (zone: PileZone) =>
      setPile((open) => (open?.zone === zone ? null : { seat: open?.seat ?? table.youSeat, zone })),
    [table.youSeat],
  );
  usePing({ view, enabled: connected, onPing: table.ping });
  const nPlayers = view?.players.length ?? 0;
  // read through a ref: a vista change must not re-register the key handlers mid-event
  const vistaRef = useRef(vista);
  vistaRef.current = vista;
  const onVistaKey = useCallback(
    (key: string) => {
      const next = onVista ? vistaForKey(key, nPlayers, table.youSeat, vistaRef.current) : null;
      if (next) onVista!(next);
      return !!next;
    },
    [onVista, nPlayers, table.youSeat],
  );
  const closeMenus = useCallback(() => {
    setMenu(null);
    setBatchMenuAt(null);
  }, []);
  const onCardKey = useCardKeys({
    view,
    you: youSeat,
    enabled: gesturesOn,
    menuId: menu?.objectId ?? null,
    batchOpen: batchMenuAt !== null,
    selection: batchSelect,
    act: table.act,
    closeMenus,
    openMenu: (cards, at) => {
      if (cards.length > 1) {
        setMenu(null);
        setBatchMenuAt(at);
      } else {
        setBatchMenuAt(null);
        setMenu({ objectId: cards[0]!.objectId, ...at });
      }
    },
    aim: gestures.aim,
  });
  const act = table.act;
  const tableKeys = useMemo(
    () =>
      gesturesOn
        ? {
            onCardKey,
            onDraw: () => act({ type: 'manual.draw', seat: youSeat, player: youSeat, count: 1 }),
            onStartTurn: () => {
              if (view.turn.active === youSeat && ['untap', 'upkeep', 'draw'].includes(view.turn.step)) act({ type: 'manual.startTurn', seat: youSeat });
            },
            // Ctrl+A: the permanents you control, wherever they are drawn
            onSelectField: () =>
              setBatchSelect(new Set(view?.battlefield.filter((o) => o.controller === youSeat).map((o) => o.objectId) ?? [])),
            onMacro: (id: string) => {
              const macro = getKeyPrefs().macros.find((m) => m.id === id);
              const action = macro && expandMacro(view, youSeat, macro);
              if (action) act(action);
            },
          }
        : undefined,
    [gesturesOn, onCardKey, act, youSeat, view],
  );
  useShortcuts({
    table,
    onToggleManual: onToggleManual ?? noop,
    onToggleTokens: onToggleTokens ?? noop,
    onToggleHelp: onToggleHelp ?? noop,
    onTogglePile: togglePile,
    clearBatchSelect,
    batchCount: batchSelect.size,
    onVistaKey,
    tableKeys,
  });

  useEffect(() => {
    if (!interaction.block) setBlockDrag(null);
  }, [interaction.block]);
  useEffect(() => {
    if (!interaction.attack) setAttackDrag(null);
  }, [interaction.attack]);
  // a card that changes zone (CR 400.7) or leaves the game is a new object: drop stale ids quietly.
  // Escape clears the selection only when no menu/overlay is open (useShortcuts) — dismissing
  // CardMenu must not wipe a selection mid-build.
  useEffect(() => {
    if (!view || batchSelect.size === 0) return;
    const next = new Set([...batchSelect].filter((id) => menuCard(view, id)));
    if (next.size !== batchSelect.size) setBatchSelect(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  useEffect(() => {
    if (view) pruneApart(new Set(view.battlefield.map((o) => o.objectId)));
  }, [view]);

  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const fx = useFx();
  useDismiss(asideDrawer && asideOpen && onCloseAside ? onCloseAside : null);
  // commander art per seat, remembered past the command zone emptying (cast, or the seat lost)
  const plateOf = useSeatPlates(view);

  // the end-of-game screen shows once per ending; "Ver a mesa" hides it until a restart
  const over = !!view?.over;
  const [overDismissed, setOverDismissed] = useState(false);
  // eliminated seats this viewer took off the table — local, nobody else's view changes
  const [hiddenOut, setHiddenOut] = useState<ReadonlySet<Seat>>(new Set());
  /** the decision id the player tucked into a PromptPill */
  const [minimizedFor, setMinimizedFor] = useState<number | null>(null);
  useEffect(() => {
    if (!over) setOverDismissed(false);
  }, [over]);
  const nextGame = useNextGame(onNextGame, () => setOverDismissed(false));

  // The versus beat plays once per table, on the first view of a fresh game —
  // not on a restart (same mount) nor on a reconnect into a game under way.
  const [introView, setIntroView] = useState<PlayerView | null>(null);
  const introSeen = useRef(skipIntro);
  // Gate the very first render too, before the effect captures the intro view.
  const introActive = !skipIntro && (!!introView || (!introSeen.current && !!view && view.turn.number <= 1 && fx.level !== 'off'));
  const completeIntro = useCallback(() => setIntroView(null), []);
  useEffect(() => {
    if (skipIntro || !view || introSeen.current) return;
    introSeen.current = true;
    if (view.turn.number <= 1 && fx.level !== 'off') setIntroView(view);
  }, [view, fx.level, skipIntro]);

  const stackDock = useStackDock(view?.stack.length ?? 0);
  const corner = useFieldCorner(bodyRef);
  const manual = !!view?.players[youSeat]?.manualAllowed;
  const tableEdits = view?.play === 'table' && manual && !view.over && connected;
  const layoutIdFor = useCallback((card: ObjectView) => cardLayoutId(card.cardId), [cardLayoutId]);
  const onOpenZone = useCallback((seat: Seat, zone: 'graveyard' | 'exile') => setPile({ seat, zone }), []);
  const counterStack = useCallback((stackId: number) => act({ type: 'manual.counter', seat: youSeat, stackId }), [act, youSeat]);
  const tapCard = useCallback((card: ObjectView) => act({ type: 'manual.tap', seat: youSeat, objectId: card.objectId, tapped: !card.tapped }), [act, youSeat]);
  const adjustCounter = useCallback((card: ObjectView, counter: string, delta: number) =>
    act({ type: 'manual.adjustCounters', seat: youSeat, objectId: card.objectId, counter, delta }), [act, youSeat]);
  const setCounter = useCallback((card: ObjectView, counter: string, count: number) =>
    act({ type: 'manual.setCounters', seat: youSeat, objectId: card.objectId, counter, count }), [act, youSeat]);
  const reorderStack = useCallback((stackId: number, position: number) => act({ type: 'manual.reorderStack', seat: youSeat, stackId, position }), [act, youSeat]);
  const stackNote = useCallback((text: string) => act({ type: 'manual.stackNote', seat: youSeat, text }), [act, youSeat]);
  const reorderPermanents = useCallback((objectIds: ObjectId[], before: ObjectId | null) =>
    act({ type: 'manual.reorderPermanents', seat: youSeat, objectIds, before }), [act, youSeat]);
  // A menu reads the current view/selection, while unrelated local UI keeps its callback identity.
  const onCardMenu = useCallback((card: ObjectView, e: MouseEvent) => {
    if (!view) return;
    setInspected({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, card.faceIndex, card.printId) });
    if (!canOpenCardMenu(view, youSeat, card)) {
      setMenu(null);
      setBatchMenuAt(null);
      return;
    }
    if (batchSelect.size > 1 && batchSelect.has(card.objectId)) {
      setMenu(null);
      setBatchMenuAt({ x: e.clientX, y: e.clientY });
    } else {
      setBatchMenuAt(null);
      setMenu({ objectId: card.objectId, x: e.clientX, y: e.clientY });
    }
  }, [view, youSeat, batchSelect, setInspected]);
  const g = gestures.transfer;
  const tableAttachDrag = useMemo<Pick<AttachmentDrag, 'from' | 'hover'> | null>(() => {
    const equipment = g?.sources.length === 1 ? view?.battlefield.find((o) => o.objectId === g.sources[0]) : undefined;
    return g && equipment && isDraggableAttachment(equipment)
      ? { from: equipment.objectId, hover: g.drop?.kind === 'attach' ? g.drop.host : null }
      : null;
  }, [g, view]);

  if (!view) {
    return <LoadingScreen art={bootArt} error={error} onLeave={onLeave} />;
  }

  const inspectedObject = inspected && !inspected.archived ? visibleObjects(view).get(inspected.card.objectId) : undefined;
  const inspectedOf = (o: ObjectView): InspectedCard => ({ card: o, def: view.defs[o.oracleId], art: artOf(o.oracleId, o.faceIndex, o.printId) });
  // derived from the current view like the card itself, so the list never goes stale
  const safeInspected = inspected?.archived
    ? inspected
    : inspectedObject
      ? {
          ...inspectedOf(inspectedObject),
          attachments: inspectedObject.zone === 'battlefield' ? attachmentsOf(view.battlefield, inspectedObject.objectId).map(inspectedOf) : [],
        }
      : null;
  const hoverFactCard = (card: FactCard) => {
    setInspected(inspectedFromFact(card, { ...narrative.defs, ...view.defs }));
  };
  const zones = {
    interaction,
    layoutIdFor,
    hiddenLayoutId,
    view,
    onHoverCard: setInspected,
    blockDrag,
    attackDrag,
    attachmentDrag: attachmentDrag ?? tableAttachDrag,
    attachmentEnabled: attachmentEnabled || gesturesOn,
    onCardMenu,
    onOpenZone,
    onCounterStack: manual ? counterStack : undefined,
    batchSelect,
    onToggleBatch: manual ? toggleBatch : undefined,
    onToggleBatchMany: manual ? toggleBatchMany : undefined,
    onTapCard: gesturesOn ? tapCard : undefined,
    onAdjustCounter: tableEdits ? adjustCounter : undefined,
    onSetCounter: tableEdits ? setCounter : undefined,
    onHandDragOut: gestures.beginFromHand,
    onReorderStack: gesturesOn ? reorderStack : undefined,
    onStackNote: tableEdits ? stackNote : undefined,
    onReorderPermanents: gesturesOn ? reorderPermanents : undefined,
    onFieldDragOut: gestures.beginFromHand,
  };
  const shufflingSeat = snapshot.event?.type === 'libraryShuffled' ? snapshot.event.seat : null;
  // a manual roll of anyone's, or your own "quem começa?" d20 — the others roll on their plates
  const rollEvent = snapshot.event;
  const dieRoll: { key: string; sides: DieSides; value: number; seat: Seat } | null =
    rollEvent?.type === 'dieRolled' && (rollEvent.sides === 2 || rollEvent.sides === 6 || rollEvent.sides === 20)
      ? {
          key: `${snapshot.epoch}-${narrative.turns.at(-1)?.facts.at(-1)?.id}`,
          sides: rollEvent.sides,
          value: rollEvent.result,
          seat: rollEvent.seat,
        }
      : rollEvent?.type === 'startingRollMade' && rollEvent.seat === youSeat
        ? { key: `start-${rollEvent.round}-${rollEvent.seat}`, sides: 20, value: rollEvent.result, seat: rollEvent.seat }
        : null;
  const active = view.players[view.turn.active]?.name ?? '';
  const nSeats = view.players.length;
  // only a seat still out stays hidden: a new game brings everyone back
  const hidden: ReadonlySet<Seat> = new Set([...hiddenOut].filter((s) => s !== youSeat && view.players[s]?.lost));
  const hideSeat = (seat: Seat) => setHiddenOut((cur) => new Set([...cur, seat]));
  const { opponents } = tableSeatLayout(nSeats, youSeat, hidden);
  const classic = classicSeatGrid(nSeats, youSeat, hidden);
  const onCombatPointerDown = onBlockPointerDown ?? onAttackPointerDown;
  const onBodyPointerDown = (e: ReactPointerEvent) => {
    onCombatPointerDown?.(e);
    onAttachmentPointerDown?.(e);
    onMarqueePointerDown?.(e);
  };
  const deciding = snapshot.pending ?? snapshot.nextPending;
  const visibleAway = [...awaySeats].filter(
    (seat) => seat !== youSeat && !view.players[seat]?.lost,
  );
  const livePlacement = yourMove ? placementFor(snapshot.pending) : null;
  // a minimized decision stays minimized only while it is the pending one
  const minimized = !!snapshot.pending && minimizedFor === snapshot.pending.id && (livePlacement === 'anchored' || livePlacement === 'modal');
  const minimize = () => setMinimizedFor(snapshot.pending?.id ?? null);
  // Keep the topbar "Sua vez" button mounted while the queue plays toward a
  // dock decision of yours — otherwise it unmounts (pending is held) and the
  // glow restarts on drain, which is the flicker.
  const keepDock =
    !yourMove && deciding?.seat === youSeat && placementFor(deciding) === 'dock';
  const showDock = livePlacement === 'dock' || keepDock;
  const bodyFocusClass =
    vista.kind === 'you' ? 'table__body--focus-you' : vista.kind === 'focus' ? 'table__body--focus-other' : '';
  const isFocused = (seat: Seat) =>
    seat === youSeat ? vista.kind === 'you' : vista.kind === 'focus' && vista.seat === seat;
  const seatProps = (seat: Seat): SeatPanelProps => ({
    zones,
    view,
    seat,
    interaction,
    attackDrag,
    table,
    you: seat === youSeat,
    away: awaySeats.has(seat) && seat !== youSeat && !view.players[seat]?.lost,
    focused: isFocused(seat),
    shuffling: shufflingSeat === seat,
    landsAbove: seat === youSeat && settings.landsPosition === 'acima',
    openField: settings.permanentsDisplay === 'visiveis',
    onLookLibrary: seat !== youSeat && canLookOtherLibrary(view, youSeat, seat, connected) ? () => setLibraryAccess(seat) : undefined,
    onHide: seat !== youSeat && view.players[seat]?.lost && vista.kind === 'mesa' ? () => hideSeat(seat) : undefined,
  });
  // The strip's overflow button opens its seat; invoking it again returns to the table.
  const focusSeat = (seat: Seat) => {
    if (!onVista) return;
    if (isFocused(seat)) onVista({ kind: 'mesa' });
    else if (seat === youSeat) onVista({ kind: 'you' });
    else onVista({ kind: 'focus', seat });
  };

  // ADR-051: the opening hands, from the first card dealt until turn 1 begins
  const openingHand = view.turn.number === 0 && !view.over && openingEpoch.current === snapshot.epoch;

  const board = (
    <main
      className={['table', asideOpen ? '' : 'table--aside-collapsed', asideDrawer ? 'table--aside-drawer' : '', openingHand ? 'table--opening' : '']
        .filter(Boolean)
        .join(' ')}
      onPointerDownCapture={gestures.onPointerDownCapture}
      data-effect-intensity={settings.effectIntensity}
      data-play={view.play}
      data-playmat={settings.playmat}
      data-card-size={settings.cardSize}
      data-permanents={settings.permanentsDisplay}
      data-hand-height={settings.handHeight}
    >
      <header className="topbar">
        <div className="topbar__left">
          {view.turn.number > 0 ? (
            <TurnCounter
              turn={view.turn.number}
              round={view.turn.round}
              activeName={active}
              activeSeat={view.turn.active}
              duration={<TableDuration timing={view.timing} />}
              phaseBar={
                view.play === 'table' ? (
                  <TableStepBar
                    step={view.turn.step}
                    canMove={!view.over && view.turn.active === youSeat && !!view.players[youSeat]?.manualAllowed}
                    onSet={(step) => table.act({ type: 'manual.setStep', seat: youSeat, step })}
                    explain={settings.rulesAssistant}
                  />
                ) : (
                  <PhaseBar
                    step={view.turn.step}
                    combatDamageSubstep={view.turn.combatDamageSubstep}
                    stops={table.stops}
                    onToggle={table.toggleStop}
                    yourPriority={deciding?.seat === youSeat && deciding?.kind === 'priority'}
                  />
                )
              }
            />
          ) : (
            <span className="turn-counter turn-counter--pregame">{tr("preparando a mesa…")}</span>
          )}
        </div>
        <div className="topbar__center">
          {view.over ? (
            <span className="topbar__over">
              <button type="button" className="btn-ghost topbar__result" onClick={() => setOverDismissed(false)} title={tr("Ver o resultado")}>{tr("Fim —")}{' '}{view.over.winner === null ? tr("empate") : tr("{0} venceu", [view.players[view.over.winner]?.name])}
              </button>
              {onNextGame ? (
                <button type="button" className="btn-hero btn-hero--sm" disabled={nextGame.busy} onClick={nextGame.go}>{tr("Próxima partida")}</button>
              ) : onRestart && (
                <button type="button" className="btn-hero btn-hero--sm" onClick={onRestart}>{tr("Reiniciar")}</button>
              )}
            </span>
          ) : (
            livePlacement === null && !keepDock && prompt && <span className="topbar__status">{prompt}</span>
          )}
          {minimized && snapshot.pending && prompt && <PromptPill pending={snapshot.pending} hue={youSeat} onRestore={() => setMinimizedFor(null)} />}
          {hidden.size > 0 && vista.kind === 'mesa' && (
            <button
              type="button"
              className="btn-ghost topbar__unhide"
              title={tr("Voltar com {0} para a mesa", [[...hidden].map((s) => view.players[s]?.name).join(', ')])}
              onClick={() => setHiddenOut(new Set())}
            >
              <Icon icon={Eye} size={13} />
              {hidden.size === 1 ? tr("1 eliminado fora da mesa") : tr("{0} eliminados fora da mesa", [hidden.size])}
            </button>
          )}
          <LookingChip view={view} you={youSeat} />
          {snapshot.queued > 0 && (
            <button type="button" className="topbar__queue" onClick={() => table.flush()} title={tr("Pular as animações enfileiradas (F)")}>
              {snapshot.queued}{' '}{tr("na fila")}{' '}<kbd>F</kbd>
            </button>
          )}
        </div>
        <div className="topbar__right">
          <LiveNarrative
            narrative={narrative}
            youSeat={youSeat}
            onHistory={() => setHistoryOpen(true)}
            onReveals={() => setRevealsOpen(true)}
            onHoverCard={hoverFactCard}
            onDismissAway={dismissAway}
          />
          {controls}
          {showDock && (
            <PromptDock
              prompt={livePlacement === 'dock' ? prompt : null}
              decisionId={deciding?.id ?? null}
              startsOpen={livePlacement === 'dock' && dockStartsOpen}
            />
          )}
        </div>
      </header>

      <div className={`table__body ${bodyFocusClass}`.trim()} ref={bodyRef} onPointerDown={onBodyPointerDown}>
        {attachmentDrag && createPortal((() => {
          const card = view.battlefield.find((o) => o.objectId === attachmentDrag.from);
          if (!card) return null;
          const art = artOf(card.oracleId, card.faceIndex, card.printId);
          const host = view.battlefield.find((o) => o.objectId === attachmentDrag.hover);
          return <div className="attachment-ghost" style={{ left: attachmentDrag.x, top: attachmentDrag.y, width: attachmentDrag.width, height: attachmentDrag.height }}>
            {art ? <img src={art} alt="" draggable={false} /> : <div className="attachment-ghost__fallback">{card.name}</div>}
            <span role="status">{host ? tr("Encaixar em {0}", [cardName(host)]) : attachmentDrag.detach ? tr("Soltar equipamento") : tr("Arraste até uma criatura")}</span>
          </div>;
        })(), document.body)}
        {vista.kind === 'mesa' && settings.tableLayout === 'classica' ? (
          <div
            className={`seats seats--classic seats--${classic.seats.length}${nSeats >= 3 ? ' seats--compact' : ''}`}
            style={{ '--seat-columns': classic.columns } as CSSProperties}
          >
            {classic.seats.map((seat) => (
              <SeatPanel key={seat} {...seatProps(seat)} />
            ))}
          </div>
        ) : vista.kind === 'mesa' ? (
          <div className={`seats seats--strips seats--compact${opponents.length === 0 ? ' seats--alone' : ''}`} style={{ '--strips': opponents.length } as CSSProperties}>
            {opponents.length > 0 && (
              <div className="opp-strips">
                {opponents.map((seat) => (
                  <OpponentStrip
                    key={seat}
                    zones={zones}
                    seat={seat}
                    bar={<SeatBar {...seatProps(seat)} variant="strip" />}
                    cue={priorityCue(deciding, seat, false) === 'priority' ? <span className="seat__cue seat__cue--prio">{tr("Prioridade")}</span> : null}
                    onFocus={onVista ? () => focusSeat(seat) : undefined}
                  />
                ))}
              </div>
            )}
            <SeatPanel {...seatProps(youSeat)} />
          </div>
        ) : vista.kind === 'focus' ? (
          <div className="seats seats--focus">
            <div className="seat-focus">
              <SeatPanel {...seatProps(vista.seat)} />
            </div>
          </div>
        ) : (
          <div className="seats seats--focus">
            <SeatPanel {...seatProps(youSeat)} />
          </div>
        )}

        <DeclaredCombatArrows containerRef={bodyRef} view={view} />
        {view.play === 'table' && (
          <TableMarkArrows
            containerRef={bodyRef}
            view={view}
            store={gestures.store}
            you={youSeat}
            onRemove={tableEdits
              ? (m) => table.act({ type: 'manual.removeMarks', seat: youSeat, turn: view.turn.number, marks: [{ kind: m.kind, source: m.source, target: m.target }] })
              : undefined}
          />
        )}
        {interaction.block && <CombatArrows containerRef={bodyRef} block={interaction.block} drag={blockDrag} hue={youSeat} />}
        {interaction.attack && <AttackArrows containerRef={bodyRef} attack={interaction.attack} drag={attackDrag} hue={youSeat} />}
        {view.turn.number > 0 && (
          <PhaseSting step={view.turn.step} turn={view.turn.number} active={view.turn.active} queued={snapshot.queued} />
        )}
        {marqueeRect && (
          <div
            className="marquee"
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.right - marqueeRect.left,
              height: marqueeRect.bottom - marqueeRect.top,
            }}
          />
        )}
      </div>

      {/* Auto-retrying (I4, ADR-050): the host can come back with the game intact
          (a Worker deploy), so this blocks input instead of offering the
          dead-end banner below — a click during the gap is silently dropped
          by networkRelay.ts (no outbox), so a click-catcher is what makes that
          honest instead of confusing. */}
      {mode === 'network' && !connected && retrying && (
        <div className="reconnect-overlay" role="status" aria-live="polite">
          <div className="reconnect-overlay__panel">
            <span className="reconnect-overlay__spinner" aria-hidden="true" />
            <span>{tr("reconectando ao host")}{reconnectAttempt > 0 ? tr(" — tentativa {0} de {1}", [reconnectAttempt, maxReconnectAttempts]) : ''}…
            </span>
          </div>
        </div>
      )}
      <TableDragLayer view={view} you={youSeat} store={gestures.store} landsAbove={settings.landsPosition === 'acima'} />
      {/* principle 5: docks and notices float in the top right corner of your field, never over your hand (fieldCorner.ts) */}
      <div className={['table-corner', view.turn.number === 0 ? 'table-corner--pregame' : ''].filter(Boolean).join(' ')} style={corner}>
        {view.turn.number > 0 && (
          <div className="table-corner__docks">
            {manual && (
              <BatchDock
                count={batchSelect.size}
                onAct={(e) => {
                  const opens = selectionMenu(view, youSeat, batchSelect);
                  setMenu(opens?.kind === 'card' ? { objectId: opens.objectId, x: e.clientX, y: e.clientY } : null);
                  setBatchMenuAt(opens?.kind === 'batch' ? { x: e.clientX, y: e.clientY } : null);
                }}
                onClear={clearBatchSelect}
              />
            )}
            {view.play === 'table' && (
              <MarksDock
                count={view.marks?.length ?? 0}
                onClear={tableEdits && view.marks?.some((m) => m.by === youSeat) ? () => table.act({ type: 'manual.clearMarks', seat: youSeat, turn: view.turn.number }) : undefined}
              />
            )}
            <StackDockButton view={view} dock={stackDock} />
          </div>
        )}
        {/* notices on the right, the stack's panel beside them: a long banner never squeezes the stack shut */}
        <div className="table-corner__below">
          <div className="table-corner__alerts">
            {notice && (
              <div className="table-notice" role="status" onClick={() => setNotice(null)}>
                {notice}
              </div>
            )}
            {error && (
              <div className="banner banner--error">
                <span>{errorMessage(error)}</span>
                {onReportError && (
                  <button type="button" className="banner__report" onClick={() => onReportError(error)}>{tr("Reportar")}</button>
                )}
              </div>
            )}
            {mode === 'network' && !connected && !retrying && (
              <div className="banner banner--warning">
                <span>{tr("desconectado do host")}{disconnectReason ? `. ${errorMessage(disconnectReason)}` : ''}</span>
                <span className="banner__actions">
                  <button type="button" className="banner__report" onClick={() => table.reconnect()}>{tr("Reconectar")}</button>
                  {onLeave && (
                    <button type="button" className="banner__report" onClick={onLeave}>{tr("Voltar ao lobby")}</button>
                  )}
                </span>
              </div>
            )}
            {mode === 'network' && connected && visibleAway.map((seat) => {
              const name = view.players[seat]?.name ?? tr("assento {0}", [seat]);
              const tableMode = view.play === 'table';
              const canPass = tableMode ? view.turn.number > 0 && view.turn.active === seat : deciding?.seat === seat && deciding.kind === 'priority';
              const since = table.awaySince.get(seat);
              return (
                <div key={`away-${seat}`} className="banner banner--warning banner--away">
                  <span>
                    {since === undefined ? tr("{0} está ausente", [name]) : <>{tr("{0} está ausente há", [name])}{' '}<AwayFor since={since} /></>}
                  </span>
                  <span className="banner__actions">
                    {canPass && (
                      <button type="button" className="banner__report" onClick={() => table.awayAct(seat, 'pass')}>
                        {tableMode ? tr("Passar o turno") : tr("Passar prioridade")}
                      </button>
                    )}
                    {!tableMode && (
                    <button
                      type="button"
                      className="banner__report"
                      onClick={async () => {
                        if (await confirm({ title: tr("Bot no lugar"), message: tr("{0} passa a ser jogado por um bot. Continuar?", [name]), confirmLabel: tr("Bot no lugar") })) {
                          table.awayAct(seat, 'bot');
                        }
                      }}
                    >{tr("Bot no lugar")}</button>
                    )}
                    <button
                      type="button"
                      className="banner__report"
                      onClick={async () => {
                        if (await confirm({ title: tr("Eliminar jogador?"), message: tr("Eliminar {0} da partida por ausência. Continuar?", [name]), confirmLabel: tr("Eliminar"), destructive: true })) {
                          table.awayAct(seat, 'concede');
                        }
                      }}
                    >{tr("Eliminar")}</button>
                  </span>
                </div>
              );
            })}
            {mode === 'network' && table.reclaimed !== null && (
              <div className="banner banner--warning">
                <span>{tr("{0} voltou (outro aparelho)", [view.players[table.reclaimed]?.name ?? tr("assento {0}", [table.reclaimed])])}</span>
                <span className="banner__actions">
                  <button type="button" className="banner__report" onClick={() => table.clearReclaimed()}>{tr("Ok")}</button>
                </span>
              </div>
            )}
            <UndoBanners table={table} view={view} />
            <RestartBanners table={table} view={view} />
            <DangerBanner view={view} seat={youSeat} onConcede={() => table.act({ type: 'concede', seat: youSeat })} />
            <CommanderReturnBanner view={view} seat={youSeat} onReturn={returnCommander} />
            {table.restarted && (
              <div className="banner banner--warning">
                <span>
                  {view.players[table.restarted.by]?.name ?? tr("assento {0}", [table.restarted.by])}{tr("reiniciou a partida")}</span>
                <span className="banner__actions">
                  <button type="button" className="banner__report" onClick={() => table.clearRestarted()}>{tr("Ok")}</button>
                </span>
              </div>
            )}
          </div>
          <StackDockPanel {...zones} dock={stackDock} />
        </div>
      </div>

      <aside className="sidebar" data-fx={fx.level}>
        <header className="sidebar__head"><span>{tr("Referência")}</span><h2>{tr("Cartas e zonas")}</h2></header>
        <CardInspector inspected={safeInspected} manual={manual} onCardMenu={onCardMenu}
          onDetach={connected && (attachmentEnabled || gesturesOn)
            ? (card) => act({ type: 'manual.attach', seat: youSeat, objectId: card.objectId, to: null })
            : undefined} />
        {aside}

        <SeatsAccordion
          view={view}
          youSeat={youSeat}
          seats={[youSeat]}
          interaction={interaction}
          revealHistory={revealCount}
          onOpenReveals={() => setRevealsOpen(true)}
        >
          <YourCommand
            {...zones}
            seat={youSeat}
            fallbackArt={plateOf(youSeat).art}
            onSetCasts={manual ? (cardId, count) => table.act({ type: 'manual.setCommanderCasts', seat: youSeat, cardId, count }) : undefined}
            onLookLibrary={libraryAvailable ? () => setLibraryAccess(youSeat) : undefined}
            shuffling={shufflingSeat === youSeat}
          />
        </SeatsAccordion>

        <ActiveEffects view={view} onHoverCard={setInspected} onCardMenu={onCardMenu} />

      </aside>

      {historyOpen && <HistorySheet narrative={narrative} onClose={() => setHistoryOpen(false)} onHoverCard={hoverFactCard} />}
      {libraryAccess !== null && libraryAccessOpen && <LibraryAccess table={table} view={view} player={libraryAccess} onClose={() => setLibraryAccess(null)} />}
      {revealsOpen && (
        <RevealSheet
          narrative={narrative}
          youSeat={youSeat}
          nameOf={(seat) => view.players[seat]?.name ?? tr("Assento {0}", [seat])}
          onClose={() => setRevealsOpen(false)}
          onHoverCard={hoverFactCard}
        />
      )}

      {pile && (
        <ZoneOverlay
          view={view}
          seat={pile.seat}
          zone={pile.zone}
          seats={[youSeat, ...opponents]}
          onPick={(seat, zone) => setPile({ seat, zone })}
          onClose={() => setPile(null)}
          onHover={(card) => setInspected({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, 0, card.printId) })}
          onCardMenu={manual ? onCardMenu : undefined}
          interaction={interaction}
        />
      )}
      {menu && (
        <CardMenu
          key={`${menu.objectId}-${menu.x}-${menu.y}`}
          at={menu}
          view={view}
          table={table}
          onClose={closeMenu}
          batchSelect={batchSelect}
          onToggleBatch={toggleBatch}
          onCreateToken={onOpenTokens ? (fromCard) => onOpenTokens({ fromCard }) : undefined}
          counterSuggestions={counterSuggestions}
        />
      )}
      {batchMenuAt && (
        <BatchMenu
          key={`${[...batchSelect].join(',')}-${batchMenuAt.x}-${batchMenuAt.y}`}
          at={batchMenuAt}
          ids={[...batchSelect]}
          view={view}
          table={table}
          onClose={closeBatchMenu}
          onClear={clearBatchSelect}
          counterSuggestions={counterSuggestions}
        />
      )}
      {zoom.open && safeInspected && <CardZoom inspected={safeInspected} side={zoom.side} />}
      <AnimatePresence>
        {dieRoll && (
          <DieStage
            key={dieRoll.key}
            sides={dieRoll.sides}
            value={dieRoll.value}
            seat={dieRoll.seat}
            who={view.players[dieRoll.seat]?.name ?? tr("assento {0}", [dieRoll.seat])}
            own={dieRoll.seat === youSeat}
          />
        )}
      </AnimatePresence>
      {/* a card's own odd die (d4, d8…) has no 3D model: just the number */}
      {snapshot.event?.type === 'dieRolled' && !dieRoll && (
        <div className="dice-toast" key={`${snapshot.epoch}-${narrative.turns.at(-1)?.facts.at(-1)?.id}`}>
          <span className="dice-toast__who">{view.players[snapshot.event.seat]?.name}</span>
          <span className="dice-toast__die">d{snapshot.event.sides}</span>
          <b className="dice-toast__result">{snapshot.event.result}</b>
        </div>
      )}
      {/* ADR-051: shown from the first roll/pick through the reveal, gone the moment hands start being dealt. */}
      {!introActive && !openingHand && view.turn.number === 0 && view.firstPlayer && view.zones.every((z) => z.hand.length === 0) && (
        <FirstPlayerPanel
          view={view}
          youSeat={youSeat}
          firstPlayer={view.firstPlayer}
          pending={snapshot.pending}
          rollingSeat={snapshot.event?.type === 'startingRollMade' ? snapshot.event.seat : null}
          onRoll={() => {
            const p = snapshot.pending;
            if (p && isFullDecision(p) && p.kind === 'startingRoll' && p.seat === youSeat) {
              table.act({ type: 'decide', seat: youSeat, decisionId: p.id, choice: { kind: 'startingRoll' } });
            }
          }}
        />
      )}
      {/* the topbar stays above it: settings, help and leaving never wait on a keep/mulligan */}
      {!introActive && openingHand && (
        <OpeningHand
          key={`${youSeat}:${snapshot.epoch}`}
          view={view}
          youSeat={youSeat}
          pending={snapshot.pending}
          settled={snapshot.queued === 0 && snapshot.event === null}
          connected={connected}
          error={error}
          log={log}
          decide={(decisionId, choice) => table.act({ type: 'decide', seat: youSeat, decisionId, choice })}
        />
      )}
      <ImpactLayer event={snapshot.event} epoch={snapshot.epoch} view={view} />
      <PingLayer pings={table.pings} view={view} youSeat={youSeat} />
      {introView && <MatchIntro view={introView} youSeat={youSeat} onComplete={completeIntro} />}
      {livePlacement === 'anchored' && !minimized && (
        <PromptPanel prompt={prompt} yourMove={!!yourMove} pending={snapshot.pending} onMinimize={minimize} />
      )}
      {livePlacement === 'modal' && !minimized && <PromptModal prompt={prompt} onMinimize={minimize} />}
      {livePlacement === 'sheet' && prompt}
      {view.over && !overDismissed && !table.restartRequest && snapshot.queued === 0 && (
        <GameOver
          view={view}
          falls={table.falls}
          youSeat={youSeat}
          plateOf={plateOf}
          onRestart={onNextGame ? undefined : onRestart}
          nextGame={onNextGame ? nextGame : undefined}
          onLeave={onLeave}
          onDismiss={() => setOverDismissed(true)}
        />
      )}
    </main>
  );

  // the library sheets render from the prompt layer, deep below: they read the remembered art from here
  return (
    <PlayModeContext.Provider value={view.play}>
      <LayoutGroup>
        <LayoutPulse view={view} vista={vista.kind === 'focus' ? vista.seat : vista.kind} aside={`${asideOpen}${asideDrawer}`} settings={settings} />
        <SeatPlates.Provider value={plateOf}>{board}</SeatPlates.Provider>
      </LayoutGroup>
    </PlayModeContext.Provider>
  );
}

/**
 * Cards are memoized (CardBox.tsx), so a card that did not change does not
 * re-render, and Motion only measures what re-renders. This node re-renders
 * when something that moves cards changes — the board, the vista, the
 * sidebar, a setting — and inside the LayoutGroup that marks every card for
 * measuring, so the ones a new or departed neighbour pushed still slide.
 * Not on a hover: measuring every card there was a hitch per card swept.
 */
const LayoutPulse = memo(function LayoutPulse(_: { view: PlayerView; vista: string | number; aside: string; settings: unknown }) {
  return <motion.i layout aria-hidden style={{ position: 'fixed', width: 0, height: 0, pointerEvents: 'none' }} />;
});

interface SeatPanelProps {
  zones: Omit<ZoneProps, 'seat'>;
  view: PlayerView;
  seat: Seat;
  interaction: Interaction;
  attackDrag?: AttackDrag | null;
  table: TableModel;
  you?: boolean;
  away?: boolean;
  focused?: boolean;
  /** this seat's library is being shuffled right now: the event being animated */
  shuffling?: boolean;
  /** your lands above your other permanents (settings, polimento §4.10); the bar stays first and the hand last */
  landsAbove?: boolean;
  /** every permanent in view, in the open sections (settings `permanentsDisplay`) */
  openField?: boolean;
  /** another player's library chip opens the looks you may take at it (table mode) */
  onLookLibrary?: () => void;
  /** an eliminated opponent: take their seat off your table */
  onHide?: () => void;
}

/**
 * A seat's bar: life, name, marks and hand count; an opponent's also carries
 * their commander and piles (SidebarSeats.tsx). On a strip the hand's card
 * backs hide under the count.
 */
function SeatBar({
  zones,
  view,
  seat,
  interaction,
  attackDrag,
  table,
  you,
  away,
  shuffling,
  variant,
  onLookLibrary,
  onHide,
}: SeatPanelProps & { variant?: 'strip' }) {
  return (
    <PlayerBar
      view={view}
      seat={seat}
      side="top"
      you={you}
      interaction={interaction}
      attackDrag={attackDrag}
      lifeControls={view.players[table.youSeat]?.manualAllowed ? () => lifeButtons(table, view, seat) : undefined}
      lifePreviewStore={table.lifePreviewStore}
      manaControls={view.players[table.youSeat]?.manualAllowed ? manaButtons(table, view, seat) : undefined}
      onRemoveEmblem={
        view.players[table.youSeat]?.manualAllowed
          ? (emblemId) => table.act({ type: 'manual.removeEmblem', seat: table.youSeat, emblemId })
          : undefined
      }
      onCommanderDamage={
        view.play === 'table' && view.players[table.youSeat]?.manualAllowed
          ? (commander, delta, life) => table.act({ type: 'manual.adjustCommanderDamage', seat: table.youSeat, player: seat, commander, delta, life })
          : undefined
      }
      away={away}
      onHide={onHide}
      variant={variant}
      commander={you ? undefined : <OpponentCommander {...zones} seat={seat} />}
      zoneChips={you ? undefined : <OpponentZoneChips {...zones} seat={seat} shuffling={shuffling} onLookLibrary={onLookLibrary} />}
      handGhosts={variant === 'strip' ? <HandGhosts view={view} seat={seat} hiddenLayoutId={zones.hiddenLayoutId} /> : undefined}
      seatTools={
        you && view.play === 'table' && view.players[table.youSeat]?.manualAllowed && !view.over ? (<>
          <span className="playerbar__tools">
            {view.turn.active === seat && ['untap', 'upkeep', 'draw'].includes(view.turn.step) && (
              <button
                type="button"
                className={`playerbar__tool playerbar__start${view.turn.step === 'untap' ? ' is-due' : ''}`}
                title={tr("Começar turno (U) — desvira o que pode, compra 1 e vai para Principal")}
                disabled={!table.connected}
                onClick={(e) => {
                  e.stopPropagation();
                  table.act({ type: 'manual.startTurn', seat: table.youSeat });
                }}
              >
                <Icon icon={Play} size={12} />{tr("Começar turno")}
              </button>
            )}
            <button
              type="button"
              className="playerbar__tool"
              title={tr("Desvirar todas as suas permanentes")}
              disabled={!table.connected || !view.battlefield.some((o) => o.controller === seat && o.tapped)}
              onClick={(e) => {
                e.stopPropagation();
                table.act({ type: 'manual.untapAll', seat: table.youSeat, player: seat });
              }}
            >
              <Icon icon={RotateCcw} size={12} />{tr("Desvirar tudo")}
            </button>
            <button
              type="button"
              className="playerbar__tool"
              title={tr("Comprar 1 carta do grimório")}
              data-tutorial="draw-one"
              disabled={!table.connected || (view.zones[seat]?.librarySize ?? 0) === 0}
              onClick={(e) => {
                e.stopPropagation();
                table.act({ type: 'manual.draw', seat: table.youSeat, player: seat, count: 1 });
              }}
            >
              {tr("Comprar 1")}
            </button>
          </span>
          <RulesHintPill view={view} you={table.youSeat} />
        </>) : undefined
      }
    />
  );
}

/**
 * One seat's whole board: yours under the strips, or any seat in focus. The
 * life bar is at the top. Your creatures stay above your lands and hand,
 * toward the middle of the table; an opponent's creatures stay below theirs,
 * also toward the middle.
 */
function SeatPanel(props: SeatPanelProps) {
  const { zones, view, seat, table, you, focused } = props;
  const deciding = table.snapshot.pending ?? table.snapshot.nextPending;
  const cue = priorityCue(deciding, seat, !!you);
  const bar = <SeatBar {...props} />;
  const hand = (
    <div className="zone zone--hand">
      <Hand {...zones} seat={seat} />
    </div>
  );
  // Three bands, in table order: non-land permanents toward the middle of the
  // table, lands by the player, hand at the edge. A band is rendered only once
  // a card of it is actually there — creature, artifact and enchantment are
  // sections inside the non-land band, not rows reserved in advance. The
  // focused vista (styles.css) sizes every present band from the room it has,
  // one line of cards, so an empty group never shrinks the cards that exist.
  // With every permanent in view (`openField`) the bands give way to the open
  // sections every vista shares (Board.tsx `BattlefieldField`).
  const apart = usePileApart();
  const front = layoutRow(view, seat, 'front', undefined, apart);
  const middle = layoutRow(view, seat, 'middle', undefined, apart);
  const lands = layoutRow(view, seat, 'back', undefined, apart);
  const fieldRows = [front, middle].filter((r) => r.groups.length > 0);
  const fieldFit = {
    '--field-n': Math.max(1, fieldRows.reduce((sum, r) => sum + r.metrics.n, 0)),
    '--field-gutter': `${fieldRows.reduce((sum, r) => sum + r.metrics.gutter, 0) + Math.max(0, fieldRows.length - 1) * GROUP_GAP}px`,
    '--field-stackh': Math.max(1, ...fieldRows.map((r) => r.metrics.stackh)),
  } as CSSProperties;
  const field =
    fieldRows.length > 0 ? (
      <HorizontalScroll label={tr("Permanentes")} className="horizontal-scroll--field">
        <div className="zone zone--board zone--field" style={fieldFit}>
          {front.groups.length > 0 && <Battlefield {...zones} seat={seat} row="front" />}
          {middle.groups.length > 0 && <Battlefield {...zones} seat={seat} row="middle" />}
        </div>
      </HorizontalScroll>
    ) : null;
  const back =
    lands.groups.length > 0 ? (
      <HorizontalScroll label={tr("Terrenos")} className="horizontal-scroll--lands">
        <div className="zone zone--board zone--back">
          <Battlefield {...zones} seat={seat} row="back" />
        </div>
      </HorizontalScroll>
    ) : null;

  return (
    <section
      data-hue={seat}
      className={[
        'seat',
        you ? 'seat--you' : 'seat--opponent',
        view.turn.active === seat ? 'is-active' : '',
        cue === 'yours' ? 'is-your-cue' : '',
        focused ? 'is-focused' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {props.openField ? (
        <>
          {bar}
          <BattlefieldField {...zones} seat={seat} landsAbove={props.landsAbove} />
          {you && hand}
        </>
      ) : you ? (
        <>
          {bar}
          {props.landsAbove ? back : field}
          {props.landsAbove ? field : back}
          {hand}
        </>
      ) : (
        <>
          {bar}
          {back}
          {field}
          {!back && !field && <span className="strip__empty">{tr("nenhuma permanente")}</span>}
        </>
      )}
      {/* local seat's plain priority window now lives in the topbar phase strip (PhaseBar's is-your-priority glow) */}
      {!you && cue === 'priority' && <span className="seat__cue seat__cue--prio">{tr("Prioridade")}</span>}
      {cue === 'yours' && <span className="seat__cue seat__cue--prio">{tr("Sua vez")}</span>}
    </section>
  );
}

/** Who else is looking at a library right now, and whose — one quiet chip that blocks nothing (R12). */
function LookingChip({ view, you }: { view: PlayerView; you: Seat }) {
  const looks = othersLooking(view, you);
  if (looks.length === 0) return null;
  const name = (s: Seat) => view.players[s]?.name ?? tr("assento {0}", [s]);
  const line = (l: LibraryLook) => l.player === l.seat
    ? tr("{0} está olhando o grimório", [name(l.seat)])
    : l.player === you
      ? tr("{0} olha o seu grimório", [name(l.seat)])
      : tr("{0} olha o grimório de {1}", [name(l.seat), name(l.player)]);
  const yours = looks.some((l) => l.player === you);
  const label = looks.length === 1
    ? line(looks[0]!)
    : yours ? tr("{0} jogadores olhando o grimório, inclusive o seu", [looks.length]) : tr("{0} jogadores olhando o grimório", [looks.length]);
  return (
    <span className={`topbar__looking${yours ? ' is-yours' : ''}`} data-hue={looks.length === 1 ? looks[0]!.seat : undefined}
      data-looking={looks.map((l) => l.seat).join(',')} data-looking-at={looks.map((l) => l.player).join(',')} role="status"
      title={looks.map(line).join('\n')}>
      <Icon icon={BookOpen} size={13} />
      <span>{label}</span>
    </span>
  );
}
