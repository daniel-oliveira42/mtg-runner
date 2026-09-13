/**
 * Semantic events: facts that happened, in order. The UI's animation queue
 * consumes these one at a time (each paired with the state AFTER it), never
 * the final state directly. Events are NOT the source of truth — the state is;
 * the action log + seed is the replay format.
 */
import type { CardId, ObjectId, Seat } from './ids';
import type { Modifier, Step, Target, Zone } from './state';
import type { CastFromZone } from './decisions';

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
  | 'mulligan';

export type GameEvent =
  | { type: 'gameStarted'; seed: number; players: number; format: string }
  | { type: 'turnBegan'; turn: number; active: Seat }
  | { type: 'stepBegan'; step: Step; active: Seat }
  | { type: 'priorityPassed'; seat: Seat }
  | {
      type: 'cardMoved';
      cardId: CardId;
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
  | { type: 'modifierRemoved'; objectId: ObjectId; modifierId: number }
  | { type: 'attackersDeclared'; seat: Seat; attackers: { objectId: ObjectId; defender: Seat }[] }
  | { type: 'blockersDeclared'; seat: Seat; blockers: { blocker: ObjectId; attacker: ObjectId }[] }
  | { type: 'combatEnded' }
  | { type: 'revealed'; objectIds: ObjectId[]; to: Seat[] | 'all'; until: 'endOfTurn' | null }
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
  | { type: 'milled'; seat: Seat; objectIds: ObjectId[] };
