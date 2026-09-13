/**
 * Actions are intents. The engine validates them and turns them into events.
 * Manual.* actions are how a human plays unscripted cards ("papelão"): they go
 * THROUGH the engine, produce events like everything else, and are refused for
 * seats without `manualAllowed` (bots).
 */
import type { ObjectId, Seat } from './ids';
import type { Choice } from './decisions';
import type { Modifier, Zone } from './state';
import type { TokenSpec } from './cards';

export type ManualZone = Exclude<Zone, 'stack'>;

export type Action =
  | { type: 'decide'; seat: Seat; decisionId: number; choice: Choice }
  | { type: 'concede'; seat: Seat }
  | { type: 'manual.moveCard'; seat: Seat; objectId: ObjectId; to: ManualZone; position?: 'top' | 'bottom' }
  | { type: 'manual.adjustLife'; seat: Seat; player: Seat; delta: number }
  | { type: 'manual.setCounters'; seat: Seat; objectId: ObjectId; counter: string; count: number }
  | { type: 'manual.tap'; seat: Seat; objectId: ObjectId; tapped: boolean }
  | { type: 'manual.addModifier'; seat: Seat; objectId: ObjectId; modifier: Omit<Modifier, 'id' | 'source'> }
  | { type: 'manual.removeModifier'; seat: Seat; objectId: ObjectId; modifierId: number }
  | { type: 'manual.reveal'; seat: Seat; objectIds: ObjectId[]; to: Seat[] | 'all'; until: 'endOfTurn' | null }
  | { type: 'manual.createToken'; seat: Seat; token: TokenSpec; controller?: Seat }
  /** remove a stack item without resolving it — the only legal way off the stack (ADR-027) */
  | { type: 'manual.counter'; seat: Seat; stackId: number; to?: 'graveyard' | 'exile' }
  | { type: 'manual.attach'; seat: Seat; objectId: ObjectId; to: ObjectId | null }
  | { type: 'manual.setController'; seat: Seat; objectId: ObjectId; controller: Seat }
  | { type: 'manual.mill'; seat: Seat; player: Seat; count: number }
  | { type: 'manual.draw'; seat: Seat; player: Seat; count: number };
