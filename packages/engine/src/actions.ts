/**
 * Actions are intents. The engine validates them and turns them into events.
 * Manual.* actions are how a human plays unscripted cards ("papelão"): they go
 * THROUGH the engine, produce events like everything else, and are refused for
 * seats without `manualAllowed` (bots).
 */
import type { CardId, ObjectId, OracleId, Seat } from './ids';
import type { Choice } from './decisions';
import type { Modifier, PlayPermission, TableMark, TableStep, Zone } from './state';
import type { ManaType, TokenSpec } from './cards';

export type ManualZone = Exclude<Zone, 'stack'>;

/** A table mark as a client asks for it: the host stamps `by`. */
export type MarkSpec = Omit<TableMark, 'by'>;

/** What a copy token may change about the card it copies ("except it's a 1/1 black and green Insect"). */
export type TokenOverrides = Partial<Pick<TokenSpec, 'name' | 'power' | 'toughness' | 'colors' | 'types' | 'subtypes'>>;

export type Action =
  | { type: 'decide'; seat: Seat; decisionId: number; choice: Choice }
  /** `away`: the table removes a seat that dropped (host `awayAct`) — `playerLost.reason` is `'away'`, not `'concede'` */
  | { type: 'concede'; seat: Seat; away?: true }
  /** Table shortcut for a runaway loop: opens `loopBreak` if the load is already high (ADR-052). */
  | { type: 'declareLoop'; seat: Seat }
  /**
   * `to: 'stack'` and moving a card off the stack are table-mode gestures only — in `'scripted'` the stack is the engine's (ADR-027).
   * `faceDown` lands in exile or, at the table, on the battlefield (a nameless 2/2).
   * `faceIndex: 1` puts a transforming or modal double-faced card onto the battlefield with its back face up.
   * `exiledBy` names who exiled a card face down — that seat may look at it too; the author when absent.
   */
  | { type: 'manual.moveCard'; seat: Seat; objectId: ObjectId; to: Zone; position?: 'top' | 'bottom'; faceDown?: boolean; faceIndex?: number; exiledBy?: Seat }
  | { type: 'manual.adjustLife'; seat: Seat; player: Seat; delta: number }
  | { type: 'manual.setLife'; seat: Seat; player: Seat; life: number }
  /** cardboard mana credit (ADR-049) — `delta` ±1, total never negative */
  | { type: 'manual.addMana'; seat: Seat; player: Seat; pip: ManaType; delta: number }
  | { type: 'manual.setMana'; seat: Seat; player: Seat; pip: ManaType; count: number }
  /** tap a recognized source into the floating pool; `pips` one chosen type per unit */
  | { type: 'manual.produceMana'; seat: Seat; objectId: ObjectId; pips: ManaType[] }
  | { type: 'manual.setCounters'; seat: Seat; objectId: ObjectId; counter: string; count: number }
  /** adds `delta` to whatever the host holds now — two seats clicking + at once both count; never below 0 */
  | { type: 'manual.adjustCounters'; seat: Seat; objectId: ObjectId; counter: string; delta: number }
  /** Persistent correction to the current displayed P/T, calculated against the host's live state. */
  | { type: 'manual.setPowerToughness'; seat: Seat; objectId: ObjectId; power?: number; toughness?: number }
  /**
   * `manual.moveCard` once per object, in the order given (the first ends on
   * top of a library or the stack). One object refused leaves the others
   * moving; a card already in `to` stays put. Ends with `cardsMovedBatch`.
   */
  | { type: 'manual.moveCards'; seat: Seat; objectIds: ObjectId[]; to: Zone; position?: 'top' | 'bottom'; faceDown?: boolean; faceIndex?: number; exiledBy?: Seat }
  | { type: 'manual.tap'; seat: Seat; objectId: ObjectId; tapped: boolean }
  | { type: 'manual.addModifier'; seat: Seat; objectId: ObjectId; modifier: Omit<Modifier, 'id' | 'source'> }
  | { type: 'manual.removeModifier'; seat: Seat; objectId: ObjectId; modifierId: number }
  | { type: 'manual.reveal'; seat: Seat; objectIds: ObjectId[]; to: Seat[] | 'all'; until: 'endOfTurn' | null }
  /** `count` tokens (1–99, default 1) enter at once, in one step */
  | { type: 'manual.createToken'; seat: Seat; token: TokenSpec; count?: number; controller?: Seat }
  /** remove a stack item without resolving it — the only legal way off the stack (ADR-027); a note just leaves */
  | { type: 'manual.counter'; seat: Seat; stackId: number; to?: 'graveyard' | 'exile' }
  | { type: 'manual.attach'; seat: Seat; objectId: ObjectId; to: ObjectId | null }
  /** turn a double-faced permanent over, in place (ADR-037: a papelão transform) */
  | { type: 'manual.transform'; seat: Seat; objectId: ObjectId }
  | { type: 'manual.setController'; seat: Seat; objectId: ObjectId; controller: Seat }
  /** table mode: a face-down permanent turns face up, in place — revealed to every seat */
  | { type: 'manual.turnFaceUp'; seat: Seat; objectId: ObjectId }
  | { type: 'manual.mill'; seat: Seat; player: Seat; count: number }
  | { type: 'manual.draw'; seat: Seat; player: Seat; count: number }
  // --- the EDHPlay kit (ADR-029) --------------------------------------------
  | { type: 'manual.shuffle'; seat: Seat; player: Seat }
  /**
   * opens `librarySearch` over `player`'s library (default: your own); the decision on hold resumes after.
   * Another player's library: only you see its cards, and what you take keeps its owner.
   */
  | { type: 'manual.searchLibrary'; seat: Seat; player?: Seat }
  /** opens an ordered, private arrangement of `player`'s whole library (default: your own) */
  | { type: 'manual.lookLibrary'; seat: Seat; player?: Seat }
  /** opens `arrangeTop` over the top `count` cards of `player`'s library, default your own (look / scry / surveil) */
  | { type: 'manual.lookTop'; seat: Seat; count: number; player?: Seat }
  /** reveals the top `count` cards of your own library to everyone until end of turn */
  | { type: 'manual.revealTop'; seat: Seat; count: number }
  /** reveals your whole hand — only the owner of a hand can reveal it */
  | { type: 'manual.revealHand'; seat: Seat; to: Seat[] | 'all' }
  | { type: 'manual.setPlayerCounter'; seat: Seat; player: Seat; counter: string; count: number }
  /** adds `delta` (negative to remove) to a player counter, floored at 0 — two clicks at once both count */
  | { type: 'manual.adjustPlayerCounter'; seat: Seat; player: Seat; counter: string; delta: number }
  /** times `cardId` (one of your commanders) was cast from the command zone — the tax is 2× this (CR 903.8) */
  | { type: 'manual.setCommanderCasts'; seat: Seat; cardId: CardId; count: number }
  | { type: 'manual.setDesignation'; seat: Seat; designation: 'monarch' | 'initiative'; player: Seat | null }
  /** a die with `sides` faces (2 = a coin), rolled with the game's RNG */
  | { type: 'manual.roll'; seat: Seat; sides: number }
  | { type: 'manual.copyToken'; seat: Seat; objectId: ObjectId; count?: number; overrides?: TokenOverrides; controller?: Seat }
  /** `to: null` revokes */
  | { type: 'manual.grantPlay'; seat: Seat; objectId: ObjectId; to: Seat | null; until: PlayPermission['until'] }
  | { type: 'manual.untapAll'; seat: Seat; player: Seat }
  | { type: 'manual.addCombat'; seat: Seat }
  | { type: 'manual.createEmblem'; seat: Seat; name: string; text: string; artId?: OracleId; controller?: Seat }
  | { type: 'manual.removeEmblem'; seat: Seat; emblemId: number }
  // --- table mode (`play: 'table'`) only ------------------------------------
  /** moves the phase marker; nothing happens with it — no untap, no draw, no trigger */
  | { type: 'manual.setStep'; seat: Seat; step: TableStep }
  /** the active seat hands the turn to the next seat alive; the marker goes back to `untap` */
  | { type: 'manual.passTurn'; seat: Seat }
  /**
   * the active seat starts its turn in one step: untaps what it controls (but
   * "doesn't untap"; a stun counter comes off instead), draws 1 (unless the
   * format skips the first draw) and moves the marker to `main1`. Only before `main1`.
   */
  | { type: 'manual.startTurn'; seat: Seat }
  /**
   * Table mode: your commander, wherever it is but the command zone, goes back
   * there (CR 903.9a, said yes to after the move). Found by `CardId`, so it
   * reaches a library card you cannot see. No tax.
   */
  | { type: 'manual.returnCommander'; seat: Seat; cardId: CardId }
  /** commander damage `player` took from `commander`, by hand; never eliminates anyone */
  | { type: 'manual.adjustCommanderDamage'; seat: Seat; player: Seat; commander: CardId; delta: number; /** also move life by -delta; default true */ life?: boolean }
  /**
   * Arrows on the table. `turn` is the turn the gesture began in: a request
   * that arrives after the turn passed is refused. Adding an existing mark or
   * removing a missing one does nothing; a second `attack` from the same
   * source replaces the first.
   */
  | { type: 'manual.addMarks'; seat: Seat; turn: number; marks: MarkSpec[] }
  | { type: 'manual.removeMarks'; seat: Seat; turn: number; marks: MarkSpec[] }
  | { type: 'manual.clearMarks'; seat: Seat; turn: number }
  /** moves one stack item to `position` counted from the top (0 = top); nothing resolves, nothing else moves */
  | { type: 'manual.reorderStack'; seat: Seat; stackId: number; position: number }
  /**
   * puts a free-text item on top of the stack — an ability, a trigger, a copy
   * of a spell — with an optional source card you can see; it reorders and
   * leaves (`manual.counter`) like the others and never resolves
   */
  | { type: 'manual.stackNote'; seat: Seat; text: string; sourceObjectId?: ObjectId }
  /** lays your permanents out on the table: `objectIds` (one card, or a pile) go right before `before` (`null` = last); display only */
  | { type: 'manual.reorderPermanents'; seat: Seat; objectIds: ObjectId[]; before: ObjectId | null }
  /**
   * A table macro: `actions` (1–60 `manual.*` gestures of the same seat, no
   * sequence inside) applied in order as one submission — one undo, all or
   * nothing. `label` names it in the log.
   */
  | { type: 'manual.sequence'; seat: Seat; label: string; actions: Action[] };
