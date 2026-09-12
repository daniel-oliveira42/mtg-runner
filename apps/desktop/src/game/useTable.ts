/**
 * One hook owns the Worker, the AnimationQueue and the client-side policy.
 * React renders `snapshot.view` — the view of the event being animated — and
 * never the state the engine has already reached.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Action, CardId, GameEvent, ObjectId, Seat } from '@mtg-runner/engine';
import { AnimationQueue, type QueueSnapshot } from './animationQueue';
import type { FromWorker, ToWorker } from './protocol';
import { BOT_SEATS, tableConfig, YOU } from './setup';

const LOG_LIMIT = 200;

export interface Table {
  /** the seat this client plays — a session value (V1.2 passo 3b), not a global constant */
  youSeat: Seat;
  snapshot: QueueSnapshot;
  viewer: Seat | 'god';
  holdPriority: boolean;
  speed: number;
  error: string | null;
  log: GameEvent[];
  /** CardId of an object we have seen move — lets hidden cards keep a stable layoutId */
  cardIdOf(objectId: ObjectId): CardId | undefined;
  act(action: Action): void;
  setViewer(v: Seat | 'god'): void;
  setHold(v: boolean): void;
  setSpeed(v: number): void;
  flush(): void;
  restart(): void;
}

export function useTable(yourDeckIndex: number | null): Table {
  const queueRef = useRef<AnimationQueue | null>(null);
  if (!queueRef.current) queueRef.current = new AnimationQueue();
  const queue = queueRef.current;

  const workerRef = useRef<Worker | null>(null);
  const cardIds = useRef(new Map<ObjectId, CardId>());

  const [seed, setSeed] = useState(42);
  const [viewer, setViewerState] = useState<Seat | 'god'>(YOU);
  const [holdPriority, setHoldState] = useState(false);
  const [speed, setSpeedState] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<GameEvent[]>([]);

  const subscribe = useCallback((fn: () => void) => queue.subscribe(fn), [queue]);
  const getSnapshot = useCallback(() => queue.getSnapshot(), [queue]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  // One Worker per game. `seed` in the deps is what makes restart() a new game.
  // No deck chosen yet (the lobby is still up) means no game to create.
  useEffect(() => {
    if (yourDeckIndex === null) return;
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    cardIds.current = new Map();
    queue.replace(null, null);
    setLog([]);
    setError(null);

    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      switch (m.type) {
        case 'steps':
          for (const s of m.steps) {
            // cardMoved always carries both ids and never a card name, so this
            // mapping is public information: it only buys a stable layoutId.
            if (s.event.type === 'cardMoved') {
              cardIds.current.set(s.event.newObjectId, s.event.cardId);
              if (s.event.oldObjectId !== null) cardIds.current.set(s.event.oldObjectId, s.event.cardId);
            }
          }
          queue.push(m.steps, m.pending);
          return;
        case 'view':
          queue.replace(m.view, m.pending);
          return;
        case 'error':
          setError(m.message);
          return;
        case 'over':
          return;
      }
    };

    const send = (msg: ToWorker) => worker.postMessage(msg);
    // Every seat without a person in it gets a bot (ADR-023) — with one human
    // that is three of them, and with four it would be none.
    send({ type: 'bots', seats: BOT_SEATS.map((seat) => ({ seat, profile: 'linear' as const })) });
    send({ type: 'options', holdPriority });
    send({ type: 'create', config: tableConfig(seed, yourDeckIndex), viewer: YOU });

    return () => {
      worker.onmessage = null;
      worker.terminate();
      workerRef.current = null;
    };
    // holdPriority is pushed by its own effect; re-creating the game on it would be wrong
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, yourDeckIndex, queue]);

  // The log follows the ANIMATION, not the arrival of the steps: a line must not
  // appear before the board shows it (same reason the queue exists at all).
  useEffect(() => {
    const e = snapshot.event;
    if (!e) return;
    setLog((l) => (l.length >= LOG_LIMIT ? [...l.slice(l.length - LOG_LIMIT + 1), e] : [...l, e]));
  }, [snapshot.event]);

  useEffect(() => {
    queue.setSpeed(speed);
  }, [queue, speed]);

  const act = useCallback((action: Action) => {
    setError(null);
    workerRef.current?.postMessage({ type: 'apply', action } satisfies ToWorker);
  }, []);

  const setViewer = useCallback((v: Seat | 'god') => {
    setViewerState(v);
    workerRef.current?.postMessage({ type: 'setViewer', viewer: v } satisfies ToWorker);
  }, []);

  const setHold = useCallback((v: boolean) => {
    setHoldState(v);
    workerRef.current?.postMessage({ type: 'options', holdPriority: v } satisfies ToWorker);
  }, []);

  const restart = useCallback(() => setSeed(Math.floor(Math.random() * 1_000_000)), []);
  const flush = useCallback(() => queue.flush(), [queue]);
  const cardIdOf = useCallback((objectId: ObjectId) => cardIds.current.get(objectId), []);

  return {
    youSeat: YOU,
    snapshot,
    viewer,
    holdPriority,
    speed,
    error,
    log,
    cardIdOf,
    act,
    setViewer,
    setHold,
    setSpeed: setSpeedState,
    flush,
    restart,
  };
}
