/**
 * project(state, seat | 'god') — the ONLY thing that crosses the Worker
 * boundary to a UI or a bot. Hidden information is a policy with dynamic
 * grants (reveals), not a static mask:
 *   - battlefield, graveyards, stack, command zones, exile: visible to all
 *   - a face-down permanent: its face to its controller (and seats it was
 *     revealed to); everyone else gets a nameless 2/2 with no card id
 *   - hand: visible to its owner and to seats it was revealed to
 *   - library: size only; individual cards only if revealed
 *   - pending: full options only for the deciding seat (options leak hand contents)
 * The god view (seat 'god') sees everything — use it to develop bots.
 */
import type { Emblem, FirstPlayerState, GameState, Modifier, PlayMode, PlayPermission, StackItem, Step, TableMark, Target } from './state';
import { displayOrder, librarySessionOf, librarySessions } from './state';
import type { CardDefinition, CardType, ManaType } from './cards';
import type { DecisionRequest, PendingSummary } from './decisions';
import type { CardId, ObjectId, OracleId, PrintId, Seat } from './ids';
import type { GameEvent } from './events';
import { computeCharacteristics } from './characteristics';
import { manaSources, type ManaSource } from './options';
import { canDeclareLoop, runawayLoad } from './runaway';

export type Viewer = Seat | 'god';

export interface ObjectView {
  objectId: ObjectId;
  cardId: CardId;
  oracleId: OracleId;
  printId?: PrintId;
  name: string;
  owner: Seat;
  controller: Seat;
  zone: string;
  tapped: boolean;
  summoningSick: boolean;
  damage: number;
  counters: Record<string, number>;
  modifiers: Modifier[];
  types: CardType[];
  subtypes: string[];
  keywords: string[];
  power: number | null;
  toughness: number | null;
  manaValue: number;
  isToken: boolean;
  scripted: boolean;
  attacking: Seat | null;
  blocking: ObjectId[];
  attachedTo: ObjectId | null;
  faceDown?: boolean;
  /** exiled face down by this seat, which sees it besides the owner */
  exiledBy?: Seat;
  mayPlay?: PlayPermission;
  /** which face of a double-faced card is up (ADR-032) */
  faceIndex: number;
  attackingPlaneswalker?: ObjectId;
}

export interface HiddenCard {
  hidden: true;
  objectId: ObjectId;
}

export interface PlayerPublic {
  seat: Seat;
  name: string;
  life: number;
  lost: boolean;
  manualAllowed: boolean;
  landsPlayedThisTurn: number;
  commanders: CardId[];
  commanderDamage: Record<CardId, number>;
  /** casts from the command zone per commander — each one adds {2} to the next (CR 903.8) */
  commanderCasts: Record<CardId, number>;
  handSize: number;
  librarySize: number;
  /** untapped mana this seat could tap right now — lands and dorks alike, one source worth one or more mana (ADR-015, ADR-022) */
  manaSources: ManaSource[];
  /** poison, energy, experience, … (ADR-029) */
  counters: Record<string, number>;
  /** floating mana this step (ADR-049); omitted zeros */
  mana: Partial<Record<ManaType, number>>;
}

export interface ZoneView {
  hand: (ObjectView | HiddenCard)[];
  librarySize: number;
  /** revealed library cards with their position from the top */
  libraryRevealed: { index: number; card: ObjectView }[];
  graveyard: ObjectView[];
  /** a face-down card is a placeholder for everyone but its owner (ADR-029) */
  exile: (ObjectView | HiddenCard)[];
  command: ObjectView[];
}

export interface PlayerView {
  /** Wall-clock timestamps supplied by the host, persisted across reconnects. */
  timing?: {
    tableStartedAt: number;
    turnStartedAt: number | null;
    endedAt: number | null;
    /** Completed turns only; the active turn is added live by the UI. */
    playerElapsedMs?: number[];
    turnSeat?: Seat | null;
  };
  viewer: Viewer;
  format: string;
  /** `'table'`: no priority, no triggers, no SBA — the table plays by hand */
  play: PlayMode;
  /**
   * `combatDamageSubstep` is public to both seats like `step` and `priority`:
   * everyone watches combat damage land, so splitting first strike from the
   * regular pass reveals nothing a seat could not already see.
   */
  turn: {
    number: number;
    round: number;
    active: Seat;
    step: Step;
    priority: Seat | null;
    combatDamageSubstep: 'first' | 'regular' | null;
  };
  players: PlayerPublic[];
  zones: ZoneView[];
  battlefield: ObjectView[];
  stack: (StackItem & { spell: ObjectView | null })[];
  /** definitions for every visible oracleId */
  defs: Record<OracleId, CardDefinition>;
  pending: DecisionRequest | PendingSummary | null;
  /**
   * Seats with a request in `GameState.open` right now — everyone, not just the viewer: during the pregame
   * (ADR-051) a roll or mulligan/bottom; at the table after it, a library session (R12)
   */
  waiting: Seat[];
  /**
   * table mode: every library session open right now, as who looks (`seat`) at whose library (`player`) — public,
   * like `libraryOpened`; the cards stay with the looking seat
   */
  libraryLooks: { seat: Seat; player: Seat }[];
  /** who goes first and how, public regardless of the rule (ADR-051) — null when no rule was configured */
  firstPlayer: FirstPlayerState | null;
  over: { winner: Seat | null } | null;
  designations: { monarch: Seat | null; initiative: Seat | null };
  emblems: Emblem[];
  /** table mode: attack/block arrows on the table — public, they only point at the battlefield and at seats */
  marks: TableMark[];
  /** stack + waiting triggers — the table's "atalhar loop" button keys off this (ADR-052) */
  runawayLoad: number;
  canDeclareLoop: boolean;
}

export function objectView(state: GameState, objectId: ObjectId): ObjectView {
  const o = state.objects[objectId];
  if (!o) throw new Error(`no object ${objectId}`);
  const card = state.cards[o.cardId]!;
  const ch = computeCharacteristics(state, o);
  // a face-down permanent is nameless; whoever sees its face knows it by the face's name
  const def = state.defs[card.oracleId]!;
  const name = o.faceDown && o.zone === 'battlefield' ? (def.faces[o.faceIndex] ?? def.faces[0])!.name : ch.name;
  return {
    objectId,
    cardId: o.cardId,
    oracleId: card.oracleId,
    ...(card.printId ? { printId: card.printId } : {}),
    name,
    owner: card.owner,
    controller: o.controller,
    zone: o.zone,
    tapped: o.tapped,
    summoningSick: o.summoningSick,
    damage: o.damage,
    counters: { ...o.counters },
    modifiers: o.modifiers,
    types: ch.types,
    subtypes: ch.subtypes,
    keywords: ch.keywords,
    power: ch.power,
    toughness: ch.toughness,
    manaValue: ch.manaValue,
    isToken: card.isToken,
    scripted: ch.scripted,
    attacking: o.attacking,
    blocking: o.blocking,
    attachedTo: o.attachedTo,
    faceIndex: o.faceIndex,
    ...(o.attackingPlaneswalker != null ? { attackingPlaneswalker: o.attackingPlaneswalker } : {}),
    ...(o.faceDown ? { faceDown: true } : {}),
    ...(o.exiledBy !== undefined ? { exiledBy: o.exiledBy } : {}),
    ...(o.mayPlay ? { mayPlay: o.mayPlay } : {}),
  };
}

/** The oracleId of a face-down permanent as seen by a seat that may not look at it — no definition behind it. */
export const FACE_DOWN_ORACLE: OracleId = 'face-down';

/** A face-down permanent whose face this view does not show (`project`). */
export function hidesFace(card: ObjectView): boolean {
  return card.oracleId === FACE_DOWN_ORACLE;
}

/**
 * A face-down permanent for a seat that does not see its face: what the
 * table shows of it (tapped, counters, damage, attachments, the 2/2) and
 * nothing that names the card. The card id becomes the negated object id —
 * unique on the board, never a real card, and the object id is public anyway.
 */
function faceDownView(state: GameState, objectId: ObjectId): ObjectView {
  const { printId: _printId, ...v } = objectView(state, objectId);
  return { ...v, cardId: -objectId, oracleId: FACE_DOWN_ORACLE, name: '', faceIndex: 0, scripted: false };
}

function revealedTo(state: GameState, objectId: ObjectId, viewer: Seat): boolean {
  return state.reveals.some((r) => r.objectId === objectId && (r.to === 'all' || r.to.includes(viewer)));
}

export function project(state: GameState, viewer: Viewer): PlayerView {
  const god = viewer === 'god';
  const defs: Record<OracleId, CardDefinition> = {};
  const seen = (v: ObjectView) => {
    defs[v.oracleId] = state.defs[v.oracleId]!;
    return v;
  };

  // A library session's cards are shown to the seat deciding it and nobody else (ADR-029).
  const sessions = god ? librarySessions(state) : [librarySessionOf(state, viewer)].filter((x) => x !== null);
  const peek = new Set(sessions.flatMap((x) => x.cards));

  const zones: ZoneView[] = state.zones.map((z, seat) => {
    const owns = god || seat === viewer;
    const visible = (id: ObjectId) => owns || revealedTo(state, id, viewer as Seat);
    return {
      hand: z.hand.map((id) => (visible(id) ? seen(objectView(state, id)) : { hidden: true as const, objectId: id })),
      librarySize: z.library.length,
      libraryRevealed: z.library.flatMap((id, index) =>
        god || peek.has(id) || revealedTo(state, id, viewer as Seat) ? [{ index, card: seen(objectView(state, id)) }] : [],
      ),
      graveyard: z.graveyard.map((id) => seen(objectView(state, id))),
      exile: z.exile.map((id) => (viewer === 'god' || seesObject(state, id, viewer) ? seen(objectView(state, id)) : { hidden: true as const, objectId: id })),
      command: z.command.map((id) => seen(objectView(state, id))),
    };
  });

  const battlefield = displayOrder(state.battlefield, state.boardOrder).map((id) =>
    viewer === 'god' || seesObject(state, id, viewer) ? seen(objectView(state, id)) : faceDownView(state, id),
  );
  // a note's source is only pointed at, never shown through the item: it may be face down by now
  const stack = state.stack.map((item) => ({
    ...item,
    spell: item.kind !== 'note' && item.objectId !== null && state.objects[item.objectId] ? seen(objectView(state, item.objectId)) : null,
  }));

  const players: PlayerPublic[] = state.players.map((p) => ({
    seat: p.seat,
    name: p.name,
    life: p.life,
    lost: p.lost,
    manualAllowed: p.manualAllowed,
    landsPlayedThisTurn: p.landsPlayedThisTurn,
    commanders: p.commanders,
    commanderDamage: p.commanderDamage,
    commanderCasts: { ...p.commanderCasts },
    handSize: state.zones[p.seat]!.hand.length,
    librarySize: state.zones[p.seat]!.library.length,
    manaSources: manaSources(state, p.seat),
    counters: { ...p.counters },
    mana: { ...(p.mana ?? {}) },
  }));

  // ADR-051: during the pregame, the viewer's OWN open request (if any) always
  // wins — several seats decide at once, so "the" pending decision is no
  // longer only whoever `state.pending` (the open[0] mirror) currently names.
  const mine = !god ? state.open.find((r) => r.seat === viewer) : undefined;
  let pending: DecisionRequest | PendingSummary | null = mine ?? null;
  if (!pending && state.pending) {
    pending = god || state.pending.seat === viewer ? state.pending : { id: state.pending.id, seat: state.pending.seat, kind: state.pending.kind };
  }

  return {
    viewer,
    format: state.format,
    play: state.play,
    turn: {
      number: state.turn.number,
      round: state.turn.round,
      active: state.turn.active,
      step: state.turn.step,
      priority: state.turn.priority,
      combatDamageSubstep: state.turn.combatDamageSubstep,
    },
    players,
    zones,
    battlefield,
    stack,
    defs,
    pending,
    waiting: state.open.map((r) => r.seat),
    libraryLooks: state.play === 'table' ? librarySessions(state).map((r) => ({ seat: r.seat, player: r.player })) : [],
    firstPlayer: state.firstPlayer,
    over: state.over,
    designations: { ...state.designations },
    emblems: state.emblems,
    marks: state.marks ?? [],
    runawayLoad: runawayLoad(state),
    canDeclareLoop: canDeclareLoop(state),
  };
}

/**
 * Whether `viewer` sees `objectId`'s identity in `state` — the same policy
 * `project` applies zone by zone. A missing object counts as unseen. The
 * engine refuses a `manual.*` on an object its author does not see.
 */
export function seesObject(state: GameState, objectId: ObjectId, viewer: Seat): boolean {
  const o = state.objects[objectId];
  if (!o) return false;
  const owner = state.cards[o.cardId]!.owner;
  switch (o.zone) {
    case 'hand':
      return owner === viewer || revealedTo(state, objectId, viewer);
    case 'library':
      return !!librarySessionOf(state, viewer)?.cards.includes(objectId) || revealedTo(state, objectId, viewer);
    case 'exile':
      return !o.faceDown || owner === viewer || o.exiledBy === viewer || revealedTo(state, objectId, viewer) || o.mayPlay?.seat === viewer;
    case 'battlefield':
      // CR 708.5: the controller may look at a face-down permanent; the owner, as such, may not
      return !o.faceDown || o.controller === viewer || revealedTo(state, objectId, viewer);
    default:
      return true;
  }
}

/**
 * An event as `viewer` may receive it. A `cardMoved` whose card `viewer`
 * could not see where it left (`before`) nor where it landed (`after`) —
 * an opponent's draw, search, mulligan, a card put on top or bottom, a
 * face-down exile — loses `cardId` and `oldObjectId`: either would tie the
 * hidden object to a card id seen before or after. `gameStarted` carries
 * nothing hidden. `before` is null when the host has no prior state (the
 * deal at creation); the origin then counts as unseen.
 */
export function projectEvent(event: GameEvent, viewer: Viewer, before: GameState | null, after: GameState): GameEvent {
  if (viewer === 'god' || event.type !== 'cardMoved') return event;
  const seenFrom = event.oldObjectId !== null && before !== null && seesObject(before, event.oldObjectId, viewer);
  const seenTo = event.ceased || seesObject(after, event.newObjectId, viewer);
  return seenFrom || seenTo ? event : { ...event, cardId: null, oldObjectId: null };
}

/** A `PendingSummary` is exactly `{ id, seat, kind }`; every `DecisionRequest` carries something more. */
export function isFullDecision(p: PlayerView['pending']): p is DecisionRequest {
  return !!p && Object.keys(p).some((k) => k !== 'id' && k !== 'seat' && k !== 'kind');
}

/** Only objects already visible in the projection; never consult hidden card definitions. */
export function visibleObjects(view: PlayerView): ObjectView[] {
  return [
    ...view.battlefield,
    ...view.stack.flatMap((s) => s.spell ? [s.spell] : []),
    ...view.zones.flatMap((z) => [
      ...z.hand, ...z.command, ...z.graveyard, ...z.exile,
      ...(z.libraryRevealed ?? []).map((r) => r.card),
    ].filter((o): o is ObjectView => !('hidden' in o))),
  ];
}

export function findVisibleObject(view: PlayerView, id: ObjectId | null | undefined): ObjectView | null {
  return id == null ? null : visibleObjects(view).find((o) => o.objectId === id) ?? null;
}

export function targetName(view: PlayerView, t: Target): string {
  if (t.kind === 'player') return view.players[t.seat]?.name ?? `seat ${t.seat}`;
  const v = findVisibleObject(view, t.objectId);
  return v?.name ?? `#${t.objectId}`;
}
