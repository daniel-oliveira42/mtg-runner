/**
 * Messages between the UI thread and the engine Worker. The UI never holds a
 * GameState; it holds PlayerViews (one per step) and the pending decision.
 */
import type { Action, DecisionRequest, GameConfig, GameEvent, PendingSummary, PlayerView, Seat } from '@mtg-runner/engine';

export type ToWorker =
  | { type: 'create'; config: GameConfig; viewer: Seat | 'god' }
  | { type: 'apply'; action: Action }
  | { type: 'setViewer'; viewer: Seat | 'god' }
  /** bots run inside the Worker: which seats are bots and with which profile */
  | { type: 'bots'; seats: { seat: Seat; profile: 'linear' | 'random' | 'horde'; seed?: number }[] }
  /** client-side policy knobs (see autoPass.ts) */
  | { type: 'options'; holdPriority: boolean };

export interface ViewStep {
  event: GameEvent;
  view: PlayerView;
}

export type Pending = DecisionRequest | PendingSummary | null;

export type FromWorker =
  | { type: 'steps'; steps: ViewStep[]; pending: Pending }
  /** the board as it is NOW, discarding anything still queued (viewer changed, new game) */
  | { type: 'view'; view: PlayerView; pending: Pending }
  | { type: 'error'; message: string }
  | { type: 'over'; winner: Seat | null };
