/**
 * Semantic events: facts that happened, in order. The UI's animation queue
 * consumes these one at a time (each paired with the state AFTER it), never
 * the final state directly. Events are NOT the source of truth — the state is;
 * the action log + seed is the replay format.
 */
import type { CardId, ObjectId, Seat } from './ids';
import type { Emblem, Modifier, PlayPermission, Step, TableMark, Target, Zone } from './state';
import type { CastFromZone } from './decisions';
import type { ManaType } from './cards';

export type MoveReason =
  | 'draw'
  | 'play'
  | 'cast'
  | 'resolve'
  | 'destroy'
  | 'sba'
  | 'exile'
  | 'bounce'
  | 'sacrifice'
  | 'commanderReturn'
  | 'manual'
  | 'token'
  | 'discard'
  | 'mill'
  | 'counter'
  | 'fizzle'
  /** shuffled back into the library (mulligan) or put on the bottom after keeping a mulliganed hand */
  | 'mulligan'
  /** taken out of a library by a search, or out of a looked-at top (ADR-029) */
  | 'search';

export type GameEvent =
  /** no seed: it would let a seat replay every shuffle — it stays in the config, on the host */
  | { type: 'gameStarted'; players: number; format: string }
  // --- ADR-051: who goes first ---------------------------------------------
  | { type: 'startingRollMade'; seat: Seat; round: number; result: number }
  | { type: 'startingRollTied'; round: number; seats: Seat[] }
  | { type: 'startingPlayerChosen'; seat: Seat; rule: 'd20' | 'random' }
  | { type: 'turnBegan'; turn: number; active: Seat }
  | { type: 'stepBegan'; step: Step; active: Seat }
  | { type: 'priorityPassed'; seat: Seat }
  | {
      type: 'cardMoved';
      /** null (with `oldObjectId`) in a seat's projection when the card is hidden from that seat at both ends (`projectEvent`) */
      cardId: CardId | null;
      /** null when the object is created (tokens) */
      from: Zone | null;
      to: Zone;
      oldObjectId: ObjectId | null;
      newObjectId: ObjectId;
      owner: Seat;
      controller: Seat;
      reason: MoveReason;
      /** token that left the battlefield and ceased to exist — newObjectId is not in state */
      ceased?: boolean;
      manual?: boolean;
      /** landed face down: in exile, or on the battlefield at the table */
      faceDown?: true;
    }
  | { type: 'landPlayed'; seat: Seat; objectId: ObjectId }
  | {
      type: 'spellCast';
      seat: Seat;
      stackId: number;
      objectId: ObjectId;
      cardId: CardId;
      name: string;
      scripted: boolean;
      fromZone: CastFromZone;
      targets: Target[];
      /** X as paid (ADR-025); 0 when the cost had no {X} */
      x: number;
      /** a modal spell's chosen modes, by label, in printed order (ADR-042) */
      modeLabels?: string[];
    }
  | { type: 'spellResolved'; stackId: number; name: string; controller: Seat }
  /** unscripted spell resolved: the engine did nothing, the human executes the effect on the table */
  | { type: 'unscriptedResolved'; stackId: number; name: string; controller: Seat }
  /** activating a generic ability (CR 602) — never fired for a mana ability, which doesn't use the stack */
  | {
      type: 'abilityActivated';
      seat: Seat;
      stackId: number;
      objectId: ObjectId;
      cardId: CardId;
      name: string;
      targets: Target[];
      /** X as paid (ADR-025); 0 when the cost had no {X} */
      x: number;
    }
  | { type: 'spellFizzled'; stackId: number; name: string }
  | {
      type: 'triggerPushed';
      stackId: number;
      sourceObjectId: ObjectId | null;
      sourceCardId: CardId;
      name: string;
      controller: Seat;
      description: string;
      targets: Target[];
    }
  | { type: 'abilityResolved'; stackId: number; name: string; controller: Seat }
  | { type: 'manaPaid'; seat: Seat; tapped: ObjectId[]; cost: string }
  /** cardboard credit or debit on the floating pool (ADR-049) */
  | { type: 'manaChanged'; seat: Seat; pip: ManaType; delta: number; total: number }
  /** unused floating mana emptied at the end of the step (CR 500.4, ADR-049) */
  | { type: 'manaEmptied'; seat: Seat }
  | { type: 'tapped'; objectId: ObjectId; tapped: boolean; manual?: boolean }
  | {
      type: 'damageDealt';
      source: ObjectId | null;
      target: Target;
      amount: number;
      combat: boolean;
      deathtouch: boolean;
      lifelink: boolean;
      /** for player targets */
      lifeAfter?: number;
    }
  | { type: 'lifeChanged'; seat: Seat; delta: number; life: number; reason: 'gain' | 'loss' | 'manual' }
  | { type: 'countersChanged'; objectId: ObjectId; counter: string; delta: number; total: number; manual?: boolean }
  | { type: 'modifierAdded'; objectId: ObjectId; modifier: Modifier }
  | { type: 'modifierRemoved'; objectId: ObjectId; modifierId: number; note?: string }
  | { type: 'attackersDeclared'; seat: Seat; attackers: { objectId: ObjectId; defender: Seat; planeswalker?: ObjectId }[] }
  | { type: 'blockersDeclared'; seat: Seat; blockers: { blocker: ObjectId; attacker: ObjectId }[] }
  | { type: 'combatEnded' }
  /** `by` is who revealed — the actor of the manual action, or the permanent's controller for a snarl */
  | { type: 'revealed'; by: Seat; objectIds: ObjectId[]; to: Seat[] | 'all'; until: 'endOfTurn' | null }
  | { type: 'drewFromEmptyLibrary'; seat: Seat }
  | { type: 'playerLost'; seat: Seat; reason: string; removedObjectIds: ObjectId[] }
  | { type: 'gameEnded'; winner: Seat | null }
  /** a mulligan decision, whichever way it went: keep === false means the hand was just shuffled back and redrawn */
  | { type: 'mulliganDecided'; seat: Seat; keep: boolean; mulligans: number }
  | { type: 'cardsBottomed'; seat: Seat; objectIds: ObjectId[] }
  /** cleanup hand-size discard (CR 514.1) — the individual cardMoved(reason:'discard') events already fired */
  | { type: 'discarded'; seat: Seat; objectIds: ObjectId[] }
  | { type: 'spellCountered'; stackId: number; name: string; controller: Seat; to: 'graveyard' | 'exile' }
  | { type: 'attached'; objectId: ObjectId; to: ObjectId | null }
  | { type: 'controllerChanged'; objectId: ObjectId; controller: Seat }
  | { type: 'milled'; seat: Seat; objectIds: ObjectId[] }
  // --- the EDHPlay kit (ADR-029) --------------------------------------------
  | { type: 'libraryShuffled'; seat: Seat }
  /** `seat` starts looking through `player`'s library (`search`) or its top `count` cards (`top`) */
  | { type: 'libraryOpened'; seat: Seat; player: Seat; look: 'search' | 'top' | 'all'; count: number }
  /** `seat` looked through `player`'s library and took `found` card(s) out of it */
  | { type: 'librarySearched'; seat: Seat; player: Seat; found: number }
  /** the top of `player`'s library was looked at and put back: counts only, the order is hidden */
  | { type: 'libraryArranged'; seat: Seat; player: Seat; top: number; bottom: number }
  /** A manual look ended; identities and the proposed order stay private. */
  | { type: 'libraryClosed'; seat: Seat; player: Seat; cancelled: boolean }
  | { type: 'playerCounterChanged'; seat: Seat; counter: string; delta: number; total: number }
  /** the commander-tax count was corrected by hand (casting from the command zone counts on its own) */
  /** `reason` is set when the table counted it on its own: your commander left the command zone for the stack or the battlefield. */
  | { type: 'commanderCastsChanged'; seat: Seat; cardId: CardId; count: number; reason?: 'leftCommandZone' }
  /** table mode: commander damage `seat` has taken from `cardId`, adjusted by hand */
  | { type: 'commanderDamageChanged'; seat: Seat; cardId: CardId; delta: number; total: number; /** set when life moved with it (a `lifeChanged` follows) */ life?: { before: number; after: number } }
  | { type: 'designationChanged'; designation: 'monarch' | 'initiative'; seat: Seat | null }
  | { type: 'dieRolled'; seat: Seat; sides: number; result: number }
  | { type: 'playPermissionChanged'; objectId: ObjectId; seat: Seat | null; until: PlayPermission['until'] }
  | { type: 'combatAdded'; seat: Seat; extraCombats: number }
  /** table mode: `seat` started its turn by hand — emitted last, after the untaps, the draw and `stepBegan main1` */
  | { type: 'turnStarted'; seat: Seat; untapped: number; drew: number }
  /** `seat` ran a table macro (`manual.sequence`): emitted first, before what it does */
  | { type: 'macroUsed'; seat: Seat; label: string }
  | { type: 'emblemCreated'; emblem: Emblem }
  | { type: 'emblemRemoved'; emblemId: number }
  /** a double-faced permanent turned to its other face, in place (ADR-032) */
  | { type: 'transformed'; objectId: ObjectId; faceIndex: number; name: string }
  /** table mode: a face-down permanent turned face up, in place — its card is public from here on */
  | { type: 'turnedFaceUp'; seat: Seat; objectId: ObjectId; cardId: CardId; name: string }
  /**
   * `manual.moveCards` finished: `moved` pairs the old id with the new one
   * (the `cardMoved` events already fired), `failed` the objects left where
   * they were and why. Object ids only — no name a hidden zone would leak.
   */
  | {
      type: 'cardsMovedBatch';
      seat: Seat;
      to: Zone;
      moved: { from: ObjectId; to: ObjectId }[];
      failed: { objectId: ObjectId; reason: string }[];
    }
  /** table arrows drawn (`by` the seat) — nothing in the rules reads them; `skipped` sources had already left the table */
  | { type: 'marksAdded'; by: Seat; marks: TableMark[]; skipped?: ObjectId[] }
  /** `by: null` when an endpoint left the table or stopped attacking */
  | { type: 'marksRemoved'; by: Seat | null; marks: TableMark[] }
  /** every arrow wiped by the host (`null`) as the turn passes or the game ends; a seat's "Limpar" is a `marksRemoved` of its own */
  | { type: 'marksCleared'; by: Seat | null; count: number }
  /** table mode: `seat` moved a stack item to `position` from the top (0 = top) */
  | { type: 'stackReordered'; seat: Seat; stackId: number; name: string; position: number }
  /** table mode: `seat` put a note on top of the stack (`manual.stackNote`), from `sourceObjectId` if any */
  | { type: 'stackNoteAdded'; seat: Seat; stackId: number; text: string; sourceObjectId: ObjectId | null }
  /** table mode: `seat` took its note off the stack (`manual.counter`) — nothing resolved */
  | { type: 'stackNoteRemoved'; seat: Seat; stackId: number; text: string }
  /** `seat` laid its permanents out anew; `order` is the whole battlefield as the table now draws it */
  | { type: 'permanentsReordered'; seat: Seat; objectIds: ObjectId[]; before: ObjectId | null; order: ObjectId[] };
