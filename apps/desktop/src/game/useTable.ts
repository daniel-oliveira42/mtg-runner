/**
 * One hook owns the Worker, the AnimationQueue and the client-side policy.
 * React renders `snapshot.view` — the view of the event being animated — and
 * never the state the engine has already reached.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Action, CardId, GameEvent, ObjectId, PlayerView, Seat, StartingPlayerRule } from '@mtg-runner/engine';
import { AnimationQueue, type QueueSnapshot } from './animationQueue';
import { tr } from '../i18n';
import { reloadForNewBuild, sessionStore } from './staleBuild';
import type { AwayOp, FromWorker, PingTarget, RewindAnchor, ToWorker } from './protocol';
import { hydrateWire, type RestartRequest, type WireCache, type WireMessage } from '@mtg-runner/host';
import { MAX_ATTEMPTS } from './reconnect';
import { getSettings, loadSettings, subscribeSettings, updateSettings, type Settings } from './settings';
import { DEFAULT_YIELD, canArmPassTurn, parsePolicy, wirePolicy, type Phase, type SkipAheadMode, type YieldPolicy, type YieldPolicyWire } from './autoPass';
import { applySkipAheadStatus, yieldPreferences } from './skipAhead';
import { BOT_SEATS, BUNDLES, goldfishConfig, tableConfig, YOU } from './setup';
import type { Fall } from './gameSummary';
import type { DeckBundle } from './deck';
import { preloadOpeningArt } from './preloadOpeningArt';
import { warmTableArt } from './artWarmup';
import { preloadTokenCatalog } from './tokenCatalog';
import { NarrativeStore, narrativeDiagnostics, type Fact, type NarrativeSnapshot } from './narrative';
import type { UndoNotice, UndoRequest } from './undo';
import type { NextGame } from './nextGame';
import { pace } from './pacing';
import { trainingConfig, type CourseId } from './onboarding';
import { TurnAlertPresenter, TurnAlertTracker, watchTableAway } from './turnAlerts';
import { applyTouches, clearTouches, touchesFrom } from './touches';
import { LifeBurst } from '../ui/lifeBurst';
import { LifePreviewStore } from '../ui/lifePreviewStore';
import { beginPtEdit, clearPtPreviews, confirmPtEdit, settlePtPreview } from '../ui/ptPreview';

/** Swallow a brief drop (F5 / lobby→game WS swap) before painting "ausente". */
const AWAY_GRACE_MS = 2_500;
/** How long a ping stays on the table (PingLayer.tsx fades it over its last stretch). */
export const PING_LIFE_MS = 3_500;
/** informative notices go away on their own (§3.6); requests stay until answered */
const NOTICE_LIFE_MS = 4_000;
/** Host.respondRewind's answer when the request is no longer open */
const REQUEST_GONE = 'esse pedido de desfazer não está mais aberto';

/** A ping the table is showing: who pointed at what. `id` is unique per arrival. */
export interface PingFx {
  id: number;
  by: Seat;
  target: PingTarget;
}

/** Persist across Worker restarts (ADR-045) — a fresh Worker used to always reset to DEFAULT_YIELD. */
const POLICY_STORAGE_KEY = 'mtg-runner:yieldPolicy';

/** `objectId` is a face-down placeholder in `view` — someone else's hand, or a face-down exile. */
function isHiddenBox(view: PlayerView, objectId: ObjectId): boolean {
  return view.zones.some((z) => [...z.hand, ...z.exile].some((c) => 'hidden' in c && c.objectId === objectId));
}

class ValueStore<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = (): T => this.value;
  set = (value: T): void => {
    if (value === this.value) return;
    this.value = value;
    for (const fn of this.listeners) fn();
  };
}

/** Same members (and values, for a Map), in any order. */
function sameEntries<K, V>(a: ReadonlySet<K> | ReadonlyMap<K, V>, b: ReadonlySet<K> | ReadonlyMap<K, V>): boolean {
  if (a.size !== b.size) return false;
  if (a instanceof Map && b instanceof Map) return [...a].every(([k, v]) => b.has(k) && b.get(k) === v);
  return [...a.keys()].every((k) => b.has(k));
}

function sameAnchors(a: readonly RewindAnchor[], b: readonly RewindAnchor[]): boolean {
  return a.length === b.length && a.every((x, i) => x.seq === b[i]!.seq && x.label === b[i]!.label && x.seat === b[i]!.seat);
}

/** Solo deals only — an online room rolls its own seed and keeps it. */
function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

function loadPolicy(): YieldPolicy {
  try {
    const raw = localStorage.getItem(POLICY_STORAGE_KEY);
    if (!raw) return DEFAULT_YIELD;
    // passTurn/skipAhead/holdOnce are one-shot arms, not preferences. `passTurnArmedOn`
    // is a ref that resets to null on reload, so a stored F6 could never expire
    // client-side — this is the migration for anyone already carrying one.
    return yieldPreferences(parsePolicy(JSON.parse(raw) as YieldPolicyWire));
  } catch {
    return DEFAULT_YIELD;
  }
}

function savePolicy(policy: YieldPolicy): void {
  try {
    localStorage.setItem(POLICY_STORAGE_KEY, JSON.stringify(wirePolicy(yieldPreferences(policy))));
  } catch {
    // private window / storage disabled — the policy just won't survive a reload
  }
}

/**
 * Where the game comes from: a local Worker running the engine itself, or a
 * network Worker relaying a real host over WebSocket (V1.2 passo 3c). The
 * lobby UI (passo 3c-ii) is what actually offers 'network' — until then only
 * 'solo' is ever constructed, and this hook behaves exactly as before.
 */
export type TableSource =
  // `firstPlayer` (ADR-051): omitted keeps today's default (seat 0 starts).
  // `seed`: when set, the opening deal uses it; restart always rolls a fresh one.
  // `goldfish`: you alone at the hand-played table — no bots, no first-player rule.
  // `customDeck`: a workshop deck the edge resolved; wins over `yourDeckIndex`.
  | { mode: 'solo'; yourDeckIndex: number; customDeck?: DeckBundle; firstPlayer?: StartingPlayerRule; seed?: number; goldfish?: boolean; training?: boolean; trainingRun?: number; trainingCourse?: CourseId }
  | { mode: 'network'; url: string; seat: Seat };

export interface Table {
  mode: TableSource['mode'];
  /** the seat this client plays — a session value (V1.2 passo 3b), not a global constant */
  youSeat: Seat;
  snapshot: QueueSnapshot;
  viewer: Seat | 'god';
  /** hold priority (`fullControl`): respond to your own spells and stop at every window */
  holdPriority: boolean;
  passTurn: boolean;
  skipAhead: SkipAheadMode | null;
  stops: ReadonlySet<Phase>;
  speed: number;
  error: string | null;
  /** network mode only (V1.2 passo 4) — always true for 'solo' */
  connected: boolean;
  disconnectReason: string | null;
  /**
   * The relay is auto-reconnecting with backoff (I4, ADR-050) — the host can
   * come back with the game intact (a Worker deploy), so this is not the
   * dead end `disconnectReason` alone used to mean. False once the
   * table gives up (terminal close, or attempts exhausted) and falls back to
   * the manual "Reconectar" button.
   */
  retrying: boolean;
  /** 1-based attempt number of the current retry loop; 0 when not retrying */
  reconnectAttempt: number;
  /** Retry loop gives up after this many attempts (reconnect.ts's MAX_ATTEMPTS) — lets the UI show "tentativa N de M" instead of an open-ended count. */
  maxReconnectAttempts: number;
  /**
   * Human seats that dropped their game socket (network only). Empty in solo.
   * Populated from `{type:'presence'}` after a short grace so F5 does not flash.
   */
  awaySeats: ReadonlySet<Seat>;
  /** host epoch ms each away seat left at, for "ausente há 0:45" */
  awaySince: ReadonlyMap<Seat, number>;
  log: GameEvent[];
  narrative: NarrativeSnapshot;
  /** closes the "Enquanto você estava fora" block */
  dismissAway: () => void;
  diagnosticLines: string[];
  seed: number | null;
  /** every seat's elimination this game, with its turn — kept apart from the capped log (GameOver.tsx) */
  falls: readonly Fall[];
  /** yield every window on another seat's turn, stack included (ADR-045) */
  yieldOthers: boolean;
  /** points this turn `rewind` can land on, oldest first (ADR-045) */
  anchors: RewindAnchor[];
  /**
   * last rewind the table saw, for a "fulano desfez: …" banner — null once
   * dismissed. `facts` is what this seat had written for the undone stretch.
   */
  rewound: { by: Seat; undone: string[]; facts: string[] } | null;
  /** the open undo request waiting on other seats (network only) */
  rewindRequest: UndoRequest | null;
  /** how the last request ended when it did not go through; clears itself */
  rewindNotice: UndoNotice | null;
  /** what an undo to `to` would take back, as this seat's log wrote it */
  undoFacts(to: number): Fact[];
  /** last table-wide restart (network), for a "fulano reiniciou" banner — null once dismissed */
  restarted: { by: Seat } | null;
  restartRequest: RestartRequest | null;
  restartNotice: Extract<FromWorker, { type: 'restartResolved' }> | null;
  respondRestart(id: number, accept: boolean): void;
  clearRestartNotice(): void;
  /** last seat someone took over from another device through the invite — null once dismissed */
  reclaimed: Seat | null;
  /** the room went back to its waiting room ("Próxima partida", network): where it is, and who sent it there */
  nextGame: NextGame | null;
  /** live pings, at most one per seat — a newer one from the same seat replaces it */
  pings: readonly PingFx[];
  /** point something out to the whole table */
  ping(target: PingTarget): void;
  /** a visible card's Motion layoutId — the same physical card keeps it across zones */
  cardLayoutId(cardId: CardId): string;
  /** a hidden card's layoutId: its card's, when we have seen it move, else its object's */
  hiddenLayoutId(objectId: ObjectId): string;
  act(action: Action): void;
  lifePreviewStore: LifePreviewStore;
  adjustLife(player: Seat, delta: number): void;
  setLife(player: Seat, life: number): void;
  /** Paint `next` at once, then send the side the player typed. */
  setPowerToughness(objectId: ObjectId, next: { power: number; toughness: number }, field: 'power' | 'toughness'): void;
  awayAct(seat: Seat, op: AwayOp): void;
  reconnect(): void;
  setViewer(v: Seat | 'god'): void;
  setHold(v: boolean): void;
  setPassTurn(v: boolean): void;
  startPassTurn(): void;
  startSkipAhead(mode: SkipAheadMode): void;
  cancelAdvance(): void;
  setYieldOthers(v: boolean): void;
  toggleStop(phase: Phase): void;
  setSpeed(v: number): void;
  flush(): void;
  restart(): void;
  /** ADR-045: undo everything from history entry `to` onward, table-wide */
  rewind(to: number): void;
  /** accept or refuse the open request; the requester cancels it with `false` */
  respondRewind(id: number, accept: boolean): void;
  clearRewound(): void;
  clearRestarted(): void;
  clearReclaimed(): void;
}

export function useTable(source: TableSource | null): Table {
  const queueRef = useRef<AnimationQueue | null>(null);
  if (!queueRef.current) queueRef.current = new AnimationQueue();
  const queue = queueRef.current;
  const narrativeRef = useRef<NarrativeStore | null>(null);
  if (!narrativeRef.current) narrativeRef.current = new NarrativeStore();
  const narrativeStore = narrativeRef.current;
  const narrative = useSyncExternalStore(narrativeStore.subscribe, narrativeStore.getSnapshot);
  const gameIdentity = useRef<{ source: TableSource; deal: number } | null>(null);
  const needsGap = useRef(false);
  const turnAlertTracker = useRef(new TurnAlertTracker());
  const requestedViewer = useRef<Seat | 'god'>(YOU);

  const workerRef = useRef<Worker | null>(null);
  /** every card definition this worker has sent: steps carry only the new ones (wireDelta.ts) */
  const wireCache = useRef<WireCache>({ defs: {} });
  const cardIds = useRef(new Map<ObjectId, CardId>());
  /** a card revealed while leaving a hidden box keeps that box's layoutId, so it still flies from there */
  const layoutAliases = useRef(new Map<CardId, string>());
  /** the host's latest view, to tell which objects this seat holds only as hidden boxes */
  const hostView = useRef<PlayerView | null>(null);
  const lifeBursts = useRef(new Map<Seat, LifeBurst>());
  const lifePreviewStoreRef = useRef<LifePreviewStore | null>(null);
  if (!lifePreviewStoreRef.current) lifePreviewStoreRef.current = new LifePreviewStore();
  const lifePreviewStore = lifePreviewStoreRef.current;
  const clearLife = useCallback(() => {
    for (const burst of lifeBursts.current.values()) burst.cancel();
    lifeBursts.current.clear();
    lifePreviewStore.clear();
    clearPtPreviews();
  }, [lifePreviewStore]);
  const getLifeBurst = useCallback((player: Seat): LifeBurst => {
    let burst = lifeBursts.current.get(player);
    if (!burst) {
      burst = new LifeBurst(
        (delta, requestId) => workerRef.current?.postMessage({ type: 'apply', action: { type: 'manual.adjustLife', seat: sourceRef.current?.mode === 'network' ? sourceRef.current.seat : YOU, player, delta }, requestId } satisfies ToWorker),
        (value) => lifePreviewStore.set(player, value),
      );
      lifeBursts.current.set(player, burst);
    }
    return burst;
  }, [lifePreviewStore]);

  /** Bumps on solo restart so the create effect rolls a fresh seed. */
  const [soloDeal, setSoloDeal] = useState(0);
  /** When set, overrides `source.seed` for the next solo create (restart → new deal). */
  const soloRestartSeed = useRef<number | null>(null);
  /** The solo deal's seed, for bug reports. Online it stays null: the room never sends it. */
  const [seed, setSeed] = useState<number | null>(null);
  const [youSeat, setYouSeat] = useState<Seat>(YOU);
  const [viewer, setViewerState] = useState<Seat | 'god'>(YOU);
  const [yieldPolicy, setYieldState] = useState<YieldPolicy>(loadPolicy);
  const yieldPolicyRef = useRef(yieldPolicy);
  yieldPolicyRef.current = yieldPolicy;
  const passTurnArmedOn = useRef<number | null>(null);
  const [speed, setSpeedState] = useState<number>(() => loadSettings().animationSpeed);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [disconnectReason, setDisconnectReason] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [awaySeats, setAwaySeats] = useState<ReadonlySet<Seat>>(() => new Set());
  const awayShownRef = useRef<Set<Seat>>(new Set());
  const awayTimersRef = useRef<Map<Seat, ReturnType<typeof setTimeout>>>(new Map());
  const [reconnectNonce, setReconnectNonce] = useState(0);
  // A store, not state: a `steps` message sets these right after pushing the queue,
  // and two sync stores render together once where a setState costs the table a second render.
  const anchorsRef = useRef<ValueStore<RewindAnchor[]> | null>(null);
  if (!anchorsRef.current) anchorsRef.current = new ValueStore<RewindAnchor[]>([]);
  const anchorsStore = anchorsRef.current;
  const anchors = useSyncExternalStore(anchorsStore.subscribe, anchorsStore.get);
  const setAnchors = anchorsStore.set;
  const [rewound, setRewound] = useState<{ by: Seat; undone: string[]; facts: string[] } | null>(null);
  const [rewindRequest, setRewindRequest] = useState<UndoRequest | null>(null);
  const [rewindNotice, setRewindNotice] = useState<UndoNotice | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [restarted, setRestarted] = useState<{ by: Seat } | null>(null);
  const [restartRequest, setRestartRequest] = useState<RestartRequest | null>(null);
  const [restartNotice, setRestartNotice] = useState<Extract<FromWorker, { type: 'restartResolved' }> | null>(null);
  const [reclaimed, setReclaimed] = useState<Seat | null>(null);
  const [nextGame, setNextGame] = useState<NextGame | null>(null);
  const [awaySince, setAwaySince] = useState<ReadonlyMap<Seat, number>>(() => new Map());
  const [pings, setPings] = useState<readonly PingFx[]>([]);
  const pingSeq = useRef(0);
  const pingTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const sourceRef = useRef(source);
  sourceRef.current = source;

  const subscribe = useCallback((fn: () => void) => queue.subscribe(fn), [queue]);
  const getSnapshot = useCallback(() => queue.getSnapshot(), [queue]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => watchTableAway(() => narrativeStore.leave(Date.now()), () => narrativeStore.back(Date.now())), [narrativeStore]);
  useEffect(() => queue.onConsume((steps) => { narrativeStore.consume(steps); }), [queue, narrativeStore]);

  // One Worker per game. `soloDeal` in the deps is what makes solo restart() a
  // new deal (fresh random seed); network restart() asks the host instead.
  // No source chosen yet (the lobby is still up) means no game to create.
  useEffect(() => {
    if (source === null) {
      clearLife();
      if (gameIdentity.current) {
        gameIdentity.current = null;
        narrativeStore.reset(YOU);
      }
      return;
    }
    // Vite statically detects `new Worker(new URL('literal', import.meta.url))` to split
    // a worker into its own chunk — the `new URL(...)` must be inlined right here, not
    // hoisted into a variable first, or the build silently stops code-splitting it.
    const worker =
      source.mode === 'solo'
        ? new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./network.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    wireCache.current = { defs: {} };
    cardIds.current = new Map();
    layoutAliases.current = new Map();
    hostView.current = null;
    clearLife();
    queue.replace(null, null);
    const sameGame = gameIdentity.current?.source === source && gameIdentity.current.deal === soloDeal;
    if (!sameGame) {
      turnAlertTracker.current = new TurnAlertTracker();
      const preferences = yieldPreferences(yieldPolicyRef.current);
      yieldPolicyRef.current = preferences;
      setYieldState(preferences);
      passTurnArmedOn.current = null;
      narrativeStore.reset(source.mode === 'solo' ? YOU : source.seat);
      clearTouches();
      needsGap.current = false;
    } else needsGap.current = narrativeStore.getSnapshot().turns.length > 0;
    gameIdentity.current = { source, deal: soloDeal };
    setAnchors([]);
    setRewound(null);
    setRestarted(null);
    setRestartRequest(null);
    setRestartNotice(null);
    setReclaimed(null);
    setNextGame(null);
    setError(null);
    setConnected(true);
    setDisconnectReason(null);
    setRetrying(false);
    setReconnectAttempt(0);
    awayShownRef.current = new Set();
    for (const t of awayTimersRef.current.values()) clearTimeout(t);
    awayTimersRef.current.clear();
    setAwaySeats(new Set());
    setAwaySince(new Map());
    for (const t of pingTimers.current.values()) clearTimeout(t);
    pingTimers.current.clear();
    setPings([]);
    setYouSeat(source.mode === 'solo' ? YOU : source.seat);
    setViewerState(source.mode === 'solo' ? YOU : source.seat);
    requestedViewer.current = source.mode === 'solo' ? YOU : source.seat;

    // solo: this seat's deck is known up front; online, its commander or the room's /art finds it
    const ownBundle = source.mode === 'solo' ? (source.customDeck ?? BUNDLES[source.yourDeckIndex]) : undefined;
    // every steps message brings the turn's anchors anew, often the same ones
    const keepAnchors = (next: RewindAnchor[]) => {
      if (!sameAnchors(anchorsStore.get(), next)) setAnchors(next);
    };
    const turnAlerts = new TurnAlertPresenter();
    let alertTurn: number | null = null;
    const observeTurn = (view: PlayerView, live: boolean, replace = false) => {
      const you = source.mode === 'solo' ? YOU : source.seat;
      if (replace || alertTurn !== view.turn.number || view.over || view.turn.active !== you) turnAlerts.clear();
      alertTurn = view.turn.number;
      const notify = turnAlertTracker.current.observe(view, you, live);
      if (notify && !(source.mode === 'solo' && source.training)) void turnAlerts.show(view.turn.number);
    };

    // An error before the worker ever spoke is its file failing to load —
    // after a Pages deploy, an old hash this tab still asks for.
    let workerSpoke = false;
    worker.onerror = () => {
      if (workerSpoke) return;
      if (!reloadForNewBuild(sessionStore(), Date.now(), () => window.location.reload())) {
        setError(tr("A mesa não carregou. Recarregue a página."));
      }
    };
    worker.onmessage = (ev: MessageEvent<WireMessage>) => {
      workerSpoke = true;
      const m = hydrateWire(ev.data, wireCache.current);
      if ((m.type === 'steps' || m.type === 'view') && m.view.viewer !== requestedViewer.current) return;
      switch (m.type) {
        case 'skipAheadStatus': {
          const cur = yieldPolicyRef.current;
          const next = applySkipAheadStatus(cur, source.mode === 'solo' ? YOU : source.seat, m);
          if (next !== cur) {
            yieldPolicyRef.current = next;
            setYieldState(next);
          }
          return;
        }
        case 'steps':
          // Host data arrives even when background animation timers are throttled.
          // Notify only for a live turn that is still current at the end of the batch.
          observeTurn(m.view, !needsGap.current && m.steps.some((s) => s.event.type === 'turnBegan' && s.event.turn === m.view.turn.number));
          preloadOpeningArt(m.view, source.mode === 'solo' ? YOU : source.seat);
          warmTableArt(m.view, source.mode === 'solo' ? YOU : source.seat, ownBundle);
          // a token another seat found by search is in no deck this client holds
          preloadTokenCatalog();
          // Any real data from the host means the link is up — covers the first
          // connect and a manual rejoin alike, without reading a stale `connected`
          // from this closure.
          setConnected(true);
          setDisconnectReason(null);
          setRetrying(false);
          setReconnectAttempt(0);
          for (const s of m.steps) {
            // cardMoved never carries a card name, and the host drops cardId
            // when the card is hidden from this seat at both ends — the hidden
            // box then keys on its objectId. The mapping only buys a stable layoutId.
            const e = s.event;
            if (e.type === 'cardMoved' && e.cardId !== null) {
              const old = e.oldObjectId;
              if (old !== null && !cardIds.current.has(old) && hostView.current && isHiddenBox(hostView.current, old)) {
                layoutAliases.current.set(e.cardId, `obj-${old}`);
              }
              cardIds.current.set(e.newObjectId, e.cardId);
              if (old !== null) cardIds.current.set(old, e.cardId);
            }
            if (s.view) hostView.current = s.view;
          }
          hostView.current = m.view;
          for (const [seat, burst] of lifeBursts.current) burst.reconcile(m.view.players[seat]?.life ?? 0);
          if (needsGap.current) {
            narrativeStore.replace(m.steps.find((s) => s.view)?.view ?? m.view, true);
            needsGap.current = false;
          }
          narrativeStore.prepare(m.steps, m.view);
          // hand-played table only: the automated drive runs bots inside a human's action
          if (m.view.play === 'table') applyTouches(touchesFrom(m.steps, m.anchors, source.mode === 'solo' ? YOU : source.seat));
          queue.push(pace(m.steps, source.mode === 'solo' ? YOU : source.seat, m.anchors), m.pending, m.view);
          keepAnchors(m.anchors);
          return;
        case 'view':
          clearLife();
          hostView.current = m.view;
          observeTurn(m.view, false, true);
          preloadOpeningArt(m.view, source.mode === 'solo' ? YOU : source.seat);
          warmTableArt(m.view, source.mode === 'solo' ? YOU : source.seat, ownBundle);
          // a token another seat found by search is in no deck this client holds
          preloadTokenCatalog();
          setConnected(true);
          setDisconnectReason(null);
          setRetrying(false);
          setReconnectAttempt(0);
          // A fresh socket after a drop: the host re-sends `rewindPending`
          // right after this view if the request is still open, and a
          // `rewindResolved` sent while we were away never arrived.
          if (needsGap.current) {
            setRewindRequest(null);
            setRestartRequest(null);
          }
          narrativeStore.replace(m.view, needsGap.current);
          needsGap.current = false;
          queue.replace(m.view, m.pending);
          keepAnchors(m.anchors);
          return;
        case 'rewound': {
          clearLife();
          turnAlerts.clear();
          // read before rewind() marks them undone
          const facts = narrativeStore.factsFrom(m.to).map((f) => f.text);
          queue.replace(queue.getSnapshot().view, null);
          narrativeStore.rewind(m.to, m.by);
          setRewindRequest(null);
          setRewound({ by: m.by, undone: m.undone, facts });
          return;
        }
        case 'rewindPending':
          // the previous "desfez" line is old news next to a new question
          if (m.accepted.length === 0) setRewound(null);
          setRewindRequest({ id: m.id, by: m.by, to: m.to, waiting: m.waiting, accepted: m.accepted });
          return;
        case 'rewindResolved':
          setRewindRequest((cur) => (cur?.id === m.id ? null : cur));
          if (m.outcome !== 'accepted') {
            setRewindNotice({ id: m.id, by: m.by, outcome: m.outcome, ...(m.seat === undefined ? {} : { seat: m.seat }) });
            if (noticeTimer.current) clearTimeout(noticeTimer.current);
            noticeTimer.current = setTimeout(() => setRewindNotice(null), NOTICE_LIFE_MS);
          }
          return;
        case 'restartPending':
          setRestartRequest(m);
          setRestartNotice(null);
          return;
        case 'restartResolved':
          setRestartRequest((cur) => cur?.id === m.id ? null : cur);
          if (m.outcome !== 'accepted') setRestartNotice(m);
          return;
        case 'restarted':
          clearLife();
          setRestartRequest(null);
          setRestartNotice(null);
          turnAlerts.clear();
          turnAlertTracker.current = new TurnAlertTracker();
          cardIds.current = new Map();
          layoutAliases.current = new Map();
          hostView.current = null;
          queue.replace(null, null);
          narrativeStore.reset(source.mode === 'solo' ? YOU : source.seat);
          clearTouches();
          setAnchors([]);
          setRewound(null);
          setRewindRequest(null);
          setRewindNotice(null);
          setError(null);
          setRestarted({ by: m.by });
          passTurnArmedOn.current = null;
          setYieldState((cur) => {
            const next = yieldPreferences(cur);
            yieldPolicyRef.current = next;
            savePolicy(next);
            return next;
          });
          return;
        case 'pinged': {
          const fx: PingFx = { id: ++pingSeq.current, by: m.by, target: m.target };
          setPings((cur) => [...cur.filter((p) => p.by !== m.by), fx]);
          pingTimers.current.set(
            fx.id,
            setTimeout(() => {
              pingTimers.current.delete(fx.id);
              setPings((cur) => cur.filter((p) => p.id !== fx.id));
            }, PING_LIFE_MS),
          );
          return;
        }
        case 'error':
          // no clearLife: an unrelated refusal must not drop debounced presses;
          // a refused life change comes back as its own failed actionResult
          // answering a request that closed while this seat was away: drop the stale prompt
          if (m.message === REQUEST_GONE) setRewindRequest(null);
          if (m.message === 'esse pedido de reinício não está mais aberto') setRestartRequest(null);
          setError(m.message);
          return;
        case 'disconnected':
          clearLife();
          turnAlerts.clear();
          needsGap.current = true;
          setConnected(false);
          setDisconnectReason(m.reason);
          setRetrying(m.retrying === true);
          setReconnectAttempt(m.attempt ?? 0);
          return;
        case 'actionResult':
          confirmPtEdit(m.requestId, m.ok);
          for (const [seat, burst] of lifeBursts.current) {
            burst.confirm(m.requestId, m.ok, m.life);
            const displayed = queue.getSnapshot();
            burst.settle(displayed.view?.players[seat]?.life, hostView.current?.players[seat]?.life, displayed.queued === 0 && displayed.event === null);
          }
          return;
        case 'presence':
          if (source.mode !== 'network') return;
          {
            // the room repeats presence on every wake from hibernation; an unchanged one
            // must not re-render the whole table
            const next = new Set(m.away);
            const since = new Map(m.away.map((s) => [s, m.since?.[s] ?? Date.now()]));
            setAwaySince((cur) => (sameEntries(cur, since) ? cur : since));
            for (const s of [...awayShownRef.current]) {
              if (!next.has(s)) awayShownRef.current.delete(s);
            }
            for (const [s, t] of awayTimersRef.current) {
              if (!next.has(s)) {
                clearTimeout(t);
                awayTimersRef.current.delete(s);
              }
            }
            for (const s of next) {
              if (awayShownRef.current.has(s) || awayTimersRef.current.has(s)) continue;
              const timer = setTimeout(() => {
                awayTimersRef.current.delete(s);
                awayShownRef.current.add(s);
                setAwaySeats(new Set(awayShownRef.current));
              }, AWAY_GRACE_MS);
              awayTimersRef.current.set(s, timer);
            }
            setAwaySeats((cur) => (sameEntries(cur, awayShownRef.current) ? cur : new Set(awayShownRef.current)));
          }
          return;
        case 'seatReclaimed':
          if (source.mode === 'network' && m.seat !== source.seat) setReclaimed(m.seat);
          return;
        case 'nextGame':
          if (source.mode === 'network') setNextGame({ by: m.by, roomId: m.roomId, lobbyToken: m.lobbyToken });
          return;
        case 'over':
          turnAlerts.clear();
          passTurnArmedOn.current = null;
          yieldPolicyRef.current = yieldPreferences(yieldPolicyRef.current);
          setYieldState(yieldPolicyRef.current);
          return;
      }
    };

    const send = (msg: ToWorker) => worker.postMessage(msg);
    if (source.mode === 'solo') {
      // Every seat without a person in it gets a bot (ADR-023) — with one human
      // that is three of them, and with four it would be none.
      const seed = soloRestartSeed.current ?? source.seed ?? randomSeed();
      soloRestartSeed.current = null;
      send({ type: 'bots', seats: source.goldfish || source.training ? [] : BOT_SEATS.map((seat) => ({ seat, profile: 'linear' as const })) });
      send({ type: 'options', policy: wirePolicy(yieldPolicyRef.current), seat: YOU });
      const yours = source.customDeck ?? source.yourDeckIndex;
      const config = source.training ? trainingConfig() : source.goldfish ? goldfishConfig(seed, yours) : tableConfig(seed, yours, source.firstPlayer);
      setSeed(config.seed);
      worker.postMessage({ type: 'create', config, viewer: YOU, ...(source.training ? { training: source.trainingCourse ?? 'mesa' } : {}) });
    } else {
      setSeed(null);
      // The host decides bots, options and the config — this Worker only relays.
      send({ type: 'connect', url: source.url });
    }

    return () => {
      turnAlerts.dispose();
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      workerRef.current = null;
      for (const t of awayTimersRef.current.values()) clearTimeout(t);
      awayTimersRef.current.clear();
      for (const t of pingTimers.current.values()) clearTimeout(t);
      pingTimers.current.clear();
    };
    // yield policy is pushed by its own helpers; re-creating the game on it would be wrong
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soloDeal, source, queue, reconnectNonce, narrativeStore]);

  useEffect(() => {
    queue.setSpeed(speed);
  }, [queue, speed]);
  // SettingsPanel writes the speed straight into the settings store; follow it
  // so the queue (not just the effects that read the store) speeds up too.
  useEffect(
    () =>
      subscribeSettings(() => {
        const next = getSettings().animationSpeed;
        setSpeedState((cur) => (cur === next ? cur : next));
      }),
    [],
  );

  const act = useCallback((action: Action) => {
    setError(null);
    if (action.type === 'decide' && queue.getSnapshot().pending?.kind === 'priority' && yieldPolicyRef.current.holdOnce) {
      const next = { ...yieldPolicyRef.current, holdOnce: false };
      yieldPolicyRef.current = next;
      setYieldState(next);
    }
    workerRef.current?.postMessage({ type: 'apply', action } satisfies ToWorker);
  }, [queue]);

  const adjustLife = useCallback((player: Seat, delta: number) => {
    const current = hostView.current?.players[player]?.life ?? queue.getSnapshot().view?.players[player]?.life;
    if (current === undefined) return;
    setError(null);
    getLifeBurst(player).click(delta, current);
  }, [getLifeBurst, queue]);
  const setLife = useCallback((player: Seat, life: number) => {
    setError(null);
    const requestId = getLifeBurst(player).set(life);
    workerRef.current?.postMessage({ type: 'apply', action: { type: 'manual.setLife', seat: youSeat, player, life }, requestId } satisfies ToWorker);
  }, [getLifeBurst, youSeat]);
  const setPowerToughness = useCallback((objectId: ObjectId, next: { power: number; toughness: number }, field: 'power' | 'toughness') => {
    setError(null);
    const requestId = beginPtEdit(objectId, next);
    workerRef.current?.postMessage({
      type: 'apply',
      action: { type: 'manual.setPowerToughness', seat: youSeat, objectId, [field]: next[field] },
      requestId,
    } satisfies ToWorker);
  }, [youSeat]);

  useEffect(() => {
    const displayed = snapshot.view;
    const authoritative = hostView.current;
    for (const [seat, burst] of lifeBursts.current) {
      burst.settle(displayed?.players[seat]?.life, authoritative?.players[seat]?.life, snapshot.queued === 0 && snapshot.event === null);
    }
    settlePtPreview(displayed);
  }, [snapshot]);

  const awayAct = useCallback((seat: Seat, op: AwayOp) => {
    setError(null);
    workerRef.current?.postMessage({ type: 'awayAct', seat, op } satisfies ToWorker);
  }, []);

  const reconnect = useCallback(() => {
    setReconnectNonce((n) => n + 1);
  }, []);

  const setViewer = useCallback((v: Seat | 'god') => {
    if (v === viewer) return;
    requestedViewer.current = v;
    queue.flush();
    queue.replace(null, null);
    narrativeStore.select(v);
    needsGap.current = true;
    setViewerState(v);
    workerRef.current?.postMessage({ type: 'setViewer', viewer: v } satisfies ToWorker);
  }, [queue, narrativeStore, viewer]);

  // Common tail of every yield-policy setter: update state, persist it (a
  // fresh Worker used to always reset to DEFAULT_YIELD), push it to whichever
  // Worker is live. `seat` fixes the god-view bug where the policy used to
  // land on the viewer instead of the player (engine.worker.ts) — a network
  // host ignores it and uses the claimed seat instead (room.ts).
  const applyPolicy = useCallback(
    (updater: (cur: YieldPolicy) => YieldPolicy) => {
      // Compute outside setState: Strict Mode double-invokes updaters, and a
      // postMessage in there armed F6 twice — the second time on the next own
      // main 1, which skipped that whole turn down to cleanup discard.
      const cur = yieldPolicyRef.current;
      const updated = updater(cur);
      const next: YieldPolicy = {
        ...updated,
        passTurnFrom: updated.passTurn ? (passTurnArmedOn.current ?? undefined) : undefined,
      };
      yieldPolicyRef.current = next;
      savePolicy(next);
      setYieldState(next);
      workerRef.current?.postMessage({ type: 'options', policy: wirePolicy(next), seat: youSeat } satisfies ToWorker);
    },
    [youSeat],
  );

  // Steering your own yield mid-flight is the opposite of "skip ahead", so it
  // disarms F6 — same call as rewind (Host.requestRewind). It also keeps a stale
  // `passTurn: true` from riding along on an unrelated change and re-arming the
  // host: everything below posts the WHOLE policy, and the host has no way to
  // tell that repost apart from a fresh F6.
  const setHold = useCallback(
    (v: boolean) => applyPolicy((cur) => ({ ...cur, fullControl: v, passTurn: false, skipAhead: undefined, stops: new Set(cur.stops) })),
    [applyPolicy],
  );

  const setPassTurn = useCallback(
    (v: boolean) => {
      passTurnArmedOn.current = v ? (queue.getSnapshot().view?.turn.number ?? 0) : null;
      applyPolicy((cur) => ({ ...cur, passTurn: v, skipAhead: undefined, holdOnce: !v, stops: new Set(cur.stops) }));
    },
    [applyPolicy, queue],
  );

  const startSkipAhead = useCallback((mode: SkipAheadMode) => {
    const { pending, view } = queue.getSnapshot();
    if (!view || !canArmPassTurn(pending, youSeat) || !pending || view.over || !connected) return;
    passTurnArmedOn.current = null;
    applyPolicy((cur) => ({
      ...cur, passTurn: false, holdOnce: false,
      skipAhead: { mode, id: crypto.randomUUID(), fromTurn: view.turn.number, decisionId: pending.id },
    }));
  }, [applyPolicy, queue, youSeat, connected]);

  const startPassTurn = useCallback(() => {
    // The hand-played table has no priority to yield: passing the turn is the active seat's gesture.
    const { view } = queue.getSnapshot();
    if (view?.play === 'table') {
      if (!view.over && connected && view.turn.number > 0 && view.turn.active === youSeat) act({ type: 'manual.passTurn', seat: youSeat });
      return;
    }
    // Repeated clicks/keypresses keep the same one-shot command.
    if (yieldPolicyRef.current.skipAhead?.mode === 'nextTurn') return;
    startSkipAhead('nextTurn');
  }, [startSkipAhead, queue, connected, youSeat, act]);

  const cancelAdvance = useCallback(() => {
    passTurnArmedOn.current = null;
    applyPolicy((cur) => ({ ...cur, passTurn: false, skipAhead: undefined, holdOnce: true }));
  }, [applyPolicy]);

  const setYieldOthers = useCallback(
    (v: boolean) => applyPolicy((cur) => ({ ...cur, yieldOthers: v, passTurn: false, skipAhead: undefined, stops: new Set(cur.stops) })),
    [applyPolicy],
  );

  const setSpeed = useCallback((v: number) => {
    setSpeedState(v);
    updateSettings({ animationSpeed: v as Settings['animationSpeed'] });
  }, []);

  const toggleStop = useCallback(
    (phase: Phase) =>
      applyPolicy((cur) => {
        const stops = new Set(cur.stops);
        if (stops.has(phase)) stops.delete(phase);
        else stops.add(phase);
        return { ...cur, passTurn: false, skipAhead: undefined, stops };
      }),
    [applyPolicy],
  );

  const restart = useCallback(() => {
    if (sourceRef.current?.mode === 'network') {
      workerRef.current?.postMessage({ type: 'restart' } satisfies ToWorker);
      return;
    }
    // Same decks, new seed — even when the lobby pinned one for the opening deal.
    soloRestartSeed.current = randomSeed();
    setSoloDeal((n) => n + 1);
  }, []);
  const flush = useCallback(() => queue.flush(), [queue]);
  const cardLayoutId = useCallback((cardId: CardId) => layoutAliases.current.get(cardId) ?? `card-${cardId}`, []);
  const hiddenLayoutId = useCallback((objectId: ObjectId) => {
    const cardId = cardIds.current.get(objectId);
    return cardId !== undefined ? cardLayoutId(cardId) : `obj-${objectId}`;
  }, [cardLayoutId]);

  const rewind = useCallback((to: number) => {
    setError(null);
    workerRef.current?.postMessage({ type: 'rewindRequest', to } satisfies ToWorker);
  }, []);

  const ping = useCallback((target: PingTarget) => {
    workerRef.current?.postMessage({ type: 'ping', target } satisfies ToWorker);
  }, []);

  const respondRewind = useCallback((id: number, accept: boolean) => {
    setError(null);
    workerRef.current?.postMessage({ type: 'rewindRespond', id, accept } satisfies ToWorker);
  }, []);
  // a new log snapshot is what changes the answer
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const undoFacts = useCallback((to: number) => narrativeStore.factsFrom(to), [narrativeStore, narrative]);
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);

  const clearRewound = useCallback(() => setRewound(null), []);
  const respondRestart = useCallback((id: number, accept: boolean) => {
    setError(null);
    workerRef.current?.postMessage({ type: 'restartRespond', id, accept } satisfies ToWorker);
  }, []);
  const clearRestartNotice = useCallback(() => setRestartNotice(null), []);
  const clearRestarted = useCallback(() => setRestarted(null), []);
  const clearReclaimed = useCallback(() => setReclaimed(null), []);

  // F6 expires on a later turn's own main 1 (same rule as Host.clearPassTurn)
  const view = snapshot.view;
  useEffect(() => {
    if (!yieldPolicy.passTurn || !view) return;
    const armed = passTurnArmedOn.current;
    if (armed === null || view.turn.number <= armed) return;
    if (view.turn.step === 'main1' && view.turn.active === youSeat && view.stack.length === 0) {
      setPassTurn(false);
    }
  }, [view, youSeat, yieldPolicy.passTurn, setPassTurn]);

  return {
    mode: source?.mode ?? 'solo',
    youSeat,
    snapshot,
    viewer,
    holdPriority: yieldPolicy.fullControl,
    passTurn: yieldPolicy.passTurn,
    skipAhead: yieldPolicy.skipAhead?.mode ?? null,
    stops: yieldPolicy.stops,
    speed,
    error,
    connected,
    disconnectReason,
    retrying,
    reconnectAttempt,
    maxReconnectAttempts: MAX_ATTEMPTS,
    awaySeats,
    awaySince,
    log: narrativeStore.snapshotFor(youSeat).raw,
    narrative,
    dismissAway: narrativeStore.dismissAway.bind(narrativeStore),
    diagnosticLines: narrativeDiagnostics(narrativeStore.snapshotFor(youSeat)),
    seed,
    falls: narrativeStore.getFalls(),
    yieldOthers: yieldPolicy.yieldOthers,
    anchors,
    rewound,
    rewindRequest,
    rewindNotice,
    undoFacts,
    restarted,
    restartRequest,
    restartNotice,
    respondRestart,
    clearRestartNotice,
    reclaimed,
    nextGame,
    pings,
    ping,
    cardLayoutId,
    hiddenLayoutId,
    act,
    lifePreviewStore,
    adjustLife,
    setLife,
    setPowerToughness,
    awayAct,
    reconnect,
    setViewer,
    setHold,
    setPassTurn,
    startPassTurn,
    startSkipAhead,
    cancelAdvance,
    setYieldOthers,
    toggleStop,
    setSpeed,
    flush,
    restart,
    rewind,
    respondRewind,
    clearRewound,
    clearRestarted,
    clearReclaimed,
  };
}
