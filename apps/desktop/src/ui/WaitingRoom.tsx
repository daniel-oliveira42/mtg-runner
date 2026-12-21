import { errorMessage } from '../i18n/errors';
import { tr } from '../i18n';
import { useConfirmation } from './Confirmation';
/**
 * Online waiting room (V1.2.1 I2): auto-seat on join, mini deck picker from the
 * seven scripted Commander bundles. Each person says "Pronto"; the room starts on
 * the last one and fills the empty seats the room asked for with LinearBots.
 * Presence and lobby state arrive over a hibernatable WebSocket (no HTTP poll).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayMode, Seat, StartingPlayerRule } from '@mtg-runner/engine';
import { edgeHttpError } from '../game/edgeHttp';
import { expandDeckLink } from '../game/deckImport';
import { LobbyLifetime } from '../game/lobbyLifetime';
import {
  buildClientInvite,
  forgetClaimedSeat,
  loadClaimedSeat,
  loadSavedSeat,
  saveClaimedSeat,
  type ClaimedSeat,
} from '../game/onlineInvite';
import { SEATS } from '../game/setup';
import type { TableSource } from '../game/useTable';
import { Bot, Check, Link2, Minus, Play, Plus, ScrollText, SlidersHorizontal, Undo2, UserRound } from 'lucide-react';
import { artCrop, bundleByName, deckCard } from '../game/deckGallery';
import { warmDecks } from '../game/artWarmup';
import { loadCustomDecks } from '../game/customDecks';
import { buildDeckCard, toDecklistText } from '../game/deckBuild';
import { FirstPlayerPicker, loadFirstPlayerChoice, saveFirstPlayerChoice } from './FirstPlayerPicker';
import { PlayModePicker, savePlayModeChoice } from './PlayModePicker';
import { NicknameField } from './NicknameField';
import { nicknameForClaim, usePlayerNickname } from '../game/playerProfile';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';
import { DeckTile } from './frontdoor/DeckTile';
import { DeckViewer } from './frontdoor/DeckViewer';
import { AwayFor } from './AwayFor';
import { DecklistFormats } from './frontdoor/DecklistFormats';

export type BundleOption = {
  index: number;
  name: string;
  stats?: { total: number; distinct: number; scripted: number; unscripted: number };
};

export type CustomDeckStats = {
  name: string;
  stats: NonNullable<BundleOption['stats']>;
  /** absent from a room deployed before the lobby counted them */
  commanders?: number;
  /** the first commander's card image; absent without a commander or from an older room */
  art?: string;
};

/** A seat of the running game, as the room shows it to the invite (room.ts `gameSeats`). */
export type GameSeat = {
  seat: number;
  name: string;
  bot: boolean;
  lost: boolean;
  /** has a game socket right now */
  connected: boolean;
  /** host epoch ms it went away; null while connected or not yet counted away */
  awaySince: number | null;
};

export type LobbyState = {
  phase: 'lobby' | 'playing';
  labels: string[];
  botSeats: number[];
  occupancy: { seat: number; occupied: boolean }[];
  catalog: BundleOption[];
  deckPicks: Record<string, number>;
  /** ADR-054: seat → pasted decklist already resolved against D1 (name/stats only) */
  customDecks: Record<string, CustomDeckStats>;
  seatMap?: Record<string, number> | null;
  playerCount?: number | null;
  /** only once the game is on */
  game?: GameSeat[] | null;
  /** seat → nickname (lobby seats in the lobby, game seats once the game is on) */
  names?: Record<string, string>;
  /** the room's rules, the same for everyone in it */
  play?: PlayMode;
  /** null: a room from before the rules were shared (seat 0 starts) */
  firstPlayer?: StartingPlayerRule | null;
  /** lobby seat → said "Pronto" */
  ready?: Record<string, true>;
  /** the room's bot count; null fills every empty seat */
  botCount?: number | null;
};

/** `link`: an Archidekt/Moxfield link the edge could not turn into a list; `message` says why */
type DeckError = { error: string; missing?: string[]; message?: string };

const RECONNECT_MS = 1_500;
/** How often the "Partida em andamento" list asks the room again who is away. */
const IN_PROGRESS_REFRESH_MS = 5_000;

async function edgeFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { credentials: 'same-origin', ...init });
}

function accessError(res: Response): string | null {
  return edgeHttpError(res);
}

function toWsUrl(workerHttpOrigin: string, roomId: string, seat: number, token: string): string {
  const u = new URL(workerHttpOrigin.replace(/\/$/, ''));
  u.protocol = u.protocol === 'http:' ? 'ws:' : 'wss:';
  u.pathname = `/rooms/${roomId}`;
  u.search = '';
  u.searchParams.set('seat', String(seat));
  u.searchParams.set('token', token);
  return u.toString();
}

/** After start, lobby seats pack into dense game seats — rewrite the join URL. */
function withGameSeat(claimed: ClaimedSeat, seatMap: Record<string, number> | null | undefined): ClaimedSeat {
  if (!seatMap) return claimed;
  const game = seatMap[String(claimed.seat)];
  if (game === undefined) return claimed;
  const gameSeat = game as Seat;
  try {
    const u = new URL(claimed.url.replace(/^ws/i, 'http'));
    u.searchParams.set('seat', String(gameSeat));
    return { seat: gameSeat, token: claimed.token, url: u.toString().replace(/^http/i, 'ws') };
  } catch {
    return { seat: gameSeat, token: claimed.token, url: claimed.url };
  }
}

export function WaitingRoom({
  edgeUrl,
  workerUrl,
  roomId,
  lobbyToken,
  preferSeat,
  initialPlay,
  onJoin,
  onBack,
  onArt,
}: {
  /** same-origin `/api/edge` base for claim/start */
  edgeUrl: string;
  /** Worker origin (`VITE_EDGE_URL`) for lobby WebSocket */
  workerUrl: string;
  roomId: string;
  lobbyToken: string;
  /** optional seat hint from invite (?seat=); taken if free, else first free */
  preferSeat?: Seat;
  /** Choice carried from the online mode step, before room creation. */
  initialPlay?: PlayMode;
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** your pick's commander goes on the stage behind the room */
  onArt?: (art: string | undefined) => void;
}) {
  const [lobby, setLobby] = useState<LobbyState>({
    phase: 'lobby',
    labels: SEATS.map(() => '—'),
    botSeats: [],
    occupancy: SEATS.map((seat) => ({ seat, occupied: false })),
    catalog: [],
    deckPicks: {},
    customDecks: {},
    play: initialPlay,
  });
  const [claimed, setClaimed] = useState<ClaimedSeat | null>(() => loadClaimedSeat(roomId));
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  // ADR-054: "colar decklist" is a second way to pick a deck, alongside the catalog <select>.
  // and the workshop's saved decks are a third, sent the same way as a pasted list
  const [deckMode, setDeckMode] = useState<'catalog' | 'paste' | 'mine'>('catalog');
  const [myDecks] = useState(loadCustomDecks);
  const [decklistText, setDecklistText] = useState('');
  /**
   * "Trocar" on a pasted deck: the room keeps that deck until another pick
   * replaces it, so remember which one the picker is hiding (by content).
   */
  const [swappingFrom, setSwappingFrom] = useState<string | null>(null);
  const [deckError, setDeckError] = useState<DeckError | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  /** the game started without this browser holding a seat in it: pick one to go back to */
  const [inProgress, setInProgress] = useState<GameSeat[] | null>(null);
  // The rules are the room's: the creator's picks open it, anyone seated changes
  // them, and everyone sees the same (lobby push). The hand-played table has no bots.
  const play: PlayMode = lobby.play ?? initialPlay ?? 'scripted';
  const firstPlayer: StartingPlayerRule = lobby.firstPlayer ?? loadFirstPlayerChoice();
  const nickname = usePlayerNickname();
  // asked once, on the first room this device enters without a nickname; stays open while typing it
  const [askNickname] = useState(() => !nickname);
  const joined = useRef(false);
  const autoClaimed = useRef(false);
  const claimedRef = useRef<ClaimedSeat | null>(claimed);
  const socketRef = useRef<WebSocket | null>(null);
  const intentionalClose = useRef(false);
  const [lifetime] = useState(() => new LobbyLifetime(() => {
    intentionalClose.current = true;
    setExpired(true);
    socketRef.current?.close();
    socketRef.current = null;
  }));

  const roomInvite = buildClientInvite(window.location.origin, window.location.pathname, roomId, lobbyToken);
  const roomApi = `${edgeUrl}/rooms/${roomId}`;

  const remember = (next: ClaimedSeat) => {
    claimedRef.current = next;
    saveClaimedSeat(roomId, next);
    setClaimed(next);
  };

  const enterTable = useCallback(
    (mine: ClaimedSeat) => {
      if (joined.current || lifetime.expired) return;
      joined.current = true;
      intentionalClose.current = true;
      lifetime.stop();
      try {
        socketRef.current?.close();
      } catch {
        /* ignore */
      }
      socketRef.current = null;
      onJoin({
        mode: 'network',
        url: mine.url,
        seat: mine.seat,
      });
    },
    [lifetime, onJoin],
  );

  const applyLobby = useCallback(
    (data: LobbyState, join?: ClaimedSeat | null) => {
      if (lifetime.expired) return;
      setLobby({
        ...data,
        catalog: data.catalog ?? [],
        deckPicks: data.deckPicks ?? {},
        customDecks: data.customDecks ?? {},
        labels: data.labels ?? SEATS.map(() => '—'),
        seatMap: data.seatMap ?? null,
        playerCount: data.playerCount ?? null,
        names: data.names ?? {},
        ready: data.ready ?? {},
        botCount: data.botCount ?? null,
      });
      const mine = join ?? claimedRef.current;
      if (data.phase === 'playing' && mine) {
        const resolved = withGameSeat(mine, data.seatMap);
        remember(resolved);
        enterTable(resolved);
      }
    },
    [enterTable, lifetime],
  );

  const connectLobbyWs = useCallback(
    (mine: ClaimedSeat) => {
      if (joined.current || intentionalClose.current || lifetime.expired) return;
      if (!workerUrl) {
        setError(tr("Nenhum servidor configurado."));
        return;
      }
      try {
        socketRef.current?.close();
      } catch {
        /* ignore */
      }
      const url = toWsUrl(workerUrl, roomId, mine.seat, mine.token);
      const ws = new WebSocket(url);
      socketRef.current = ws;
      ws.onmessage = (ev) => {
        let msg: unknown;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object' || (msg as { type?: string }).type !== 'lobby') return;
        const { type: _t, ...rest } = msg as { type: 'lobby' } & LobbyState;
        if (lifetime.expired) return;
        setError(null);
        applyLobby(rest);
      };
      ws.onopen = () => setError(null);
      ws.onerror = () => {
        /* onclose handles reconnect */
      };
      ws.onclose = (ev) => {
        if (socketRef.current === ws) socketRef.current = null;
        if (joined.current || intentionalClose.current) return;
        // Server closed lobby sockets after start — enterTable / lobby push handles join.
        if (ev.code === 1000 && ev.reason === 'started') return;
        if (!lifetime.retryClose(ev.code, ev.reason)) return;
        lifetime.scheduleRetry(() => {
          const still = claimedRef.current;
          if (still && !joined.current && !intentionalClose.current) {
            // Upgrade failures hide HTTP status from WebSocket clients. Probe the
            // room before retrying so a missed expiration close still terminates.
            void edgeFetch(`${roomApi}?lobby=${encodeURIComponent(lobbyToken)}`)
              .then((res) => {
                if (lifetime.acceptStatus(res.status) && !joined.current && !intentionalClose.current) connectLobbyWs(still);
              })
              .catch(() => { if (!intentionalClose.current) connectLobbyWs(still); });
          }
        }, RECONNECT_MS);
      };
    },
    [applyLobby, lifetime, lobbyToken, roomApi, roomId, workerUrl],
  );

  /** The game started without a seat for this browser: ask the room who sits where. */
  const loadInProgress = useCallback(async () => {
    if (lifetime.expired) return;
    const res = await edgeFetch(`${roomApi}?lobby=${encodeURIComponent(lobbyToken)}`).catch(() => null);
    if (res && !lifetime.acceptStatus(res.status)) return;
    if (!res?.ok) return;
    const state = (await res.json()) as LobbyState;
    if (lifetime.expired) return;
    setInProgress((state.game ?? []).filter((g) => !g.bot));
  }, [lifetime, lobbyToken, roomApi]);

  const claim = useCallback(
    async (
      opts: {
        prefer?: Seat;
        deckIndex?: number;
        decklistText?: string;
        takeover?: Seat;
        play?: PlayMode;
        firstPlayer?: StartingPlayerRule;
        /** null: fill every empty seat */
        botCount?: number | null;
        ready?: boolean;
      } = {},
    ) => {
      if (lifetime.expired) return null;
      setClaiming(true);
      setError(null);
      setDeckError(null);
      try {
        const nickname = await nicknameForClaim();
        if (lifetime.expired) return null;
        const res = await edgeFetch(`${roomApi}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lobbyToken,
            token: claimedRef.current?.token,
            prefer: opts.prefer,
            seat: opts.takeover,
            takeover: opts.takeover !== undefined || undefined,
            deckIndex: opts.deckIndex,
            decklistText: opts.decklistText,
            nickname,
            play: opts.play,
            firstPlayer: opts.firstPlayer,
            botCount: opts.botCount,
            ready: opts.ready,
          }),
        });
        if (!lifetime.acceptStatus(res.status)) return null;
        const denied = accessError(res);
        if (denied) {
          setError(denied);
          return null;
        }
        if (res.status === 409) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (body.error === 'started') {
            // the game is on and holds no seat for this token (none, or one taken over since)
            claimedRef.current = null;
            setClaimed(null);
            forgetClaimedSeat(roomId);
            await loadInProgress();
            return null;
          }
          setError(
            body.error === 'full'
              ? tr("Sala cheia — os quatro assentos já estão ocupados.")
              : body.error === 'taken'
                ? tr("Esse assento já está ocupado.")
                : body.error === 'fixed-seat'
                  ? tr("Seu assento já está fixo nesta sala.")
                  : tr("Não foi possível entrar na sala agora."),
          );
          return null;
        }
        if (res.status === 422) {
          const body = (await res.json().catch(() => ({}))) as { deckError?: DeckError };
          setDeckError(
            body.deckError ?? { get error() { return tr("não deu pra resolver a decklist"); } },
          );
          return null;
        }
        if (!res.ok) {
          setError(tr("Não foi possível entrar na sala ({0}).", [res.status]));
          return null;
        }
        const data = (await res.json()) as ClaimedSeat & { phase?: LobbyState['phase'] };
        const next = { seat: data.seat, token: data.token, url: data.url };
        remember(next);
        // the same list sent again comes back identical: stop hiding it
        if (opts.decklistText) setSwappingFrom(null);
        if (data.phase === 'playing') {
          enterTable(next);
          return next;
        }
        const open = socketRef.current?.readyState === WebSocket.OPEN;
        if (!open) connectLobbyWs(next);
        return next;
      } finally {
        setClaiming(false);
      }
    },
    [connectLobbyWs, enterTable, lifetime, loadInProgress, lobbyToken, roomApi, roomId],
  );

  useEffect(() => {
    intentionalClose.current = false;
    const existing = loadClaimedSeat(roomId);
    if (existing) {
      claimedRef.current = existing;
      setClaimed(existing);
      autoClaimed.current = true;
      // This tab's seat (F5): the claim tells whether the token still holds it —
      // in the lobby it refreshes it, in a running game it goes straight back to
      // the table, and a seat someone took over lands on "Partida em andamento".
      void claim().then((next) => {
        const still = claimedRef.current;
        if (!next && still) connectLobbyWs(still);
      });
    } else if (!autoClaimed.current) {
      autoClaimed.current = true;
      const sit = () =>
        claim({ prefer: preferSeat }).then((next) => {
          if (!next) autoClaimed.current = false;
        });
      const saved = loadSavedSeat(roomId);
      if (!saved) void sit();
      // Another tab of this browser held a seat (the old one was closed). Only a
      // running game takes it back; in the lobby this tab sits on its own, so one
      // browser can still fill several lobby seats.
      else
        void edgeFetch(`${roomApi}?lobby=${encodeURIComponent(lobbyToken)}`)
          .then((res) => (lifetime.acceptStatus(res.status) && res.ok ? (res.json() as Promise<LobbyState>) : null))
          .catch(() => null)
          .then((state) => {
            if (intentionalClose.current || joined.current) return;
            if (state?.phase !== 'playing') return void sit();
            claimedRef.current = saved;
            void claim();
          });
    }
    return () => {
      intentionalClose.current = true;
      lifetime.stop();
      try {
        socketRef.current?.close();
      } catch {
        /* ignore */
      }
      socketRef.current = null;
    };
  }, [applyLobby, claim, connectLobbyWs, lifetime, lobbyToken, preferSeat, roomApi, roomId]);

  const showingInProgress = inProgress !== null;
  useEffect(() => {
    if (!showingInProgress || expired) return;
    lifetime.startPolling(() => void loadInProgress(), IN_PROGRESS_REFRESH_MS);
    return () => lifetime.stopPolling();
  }, [expired, lifetime, loadInProgress, showingInProgress]);

  const confirm = useConfirmation();
  const takeOver = async (g: GameSeat) => {
    const ask = g.connected
      ? tr("{0} está conectado agora. Assumir o assento derruba a outra conexão. Continuar?", [g.name])
      : tr("Voltar ao assento de {0}? Os outros vão ver que você voltou de outro aparelho.", [g.name]);
    if (await confirm({ title: tr("Assumir assento?"), message: ask, confirmLabel: tr("Assumir assento"), destructive: g.connected })) void claim({ takeover: g.seat as Seat });
  };

  const pickDeck = (deckIndex: number) => {
    if (!claimed) return;
    void claim({ deckIndex });
  };

  // a rule change is a claim on the seat this tab holds; the room's push brings it back to everyone
  const pickPlay = (choice: PlayMode) => {
    if (!claimedRef.current || lobby.phase !== 'lobby') return;
    savePlayModeChoice(choice);
    setLobby((l) => ({ ...l, play: choice }));
    void claim({ play: choice });
  };
  const pickFirstPlayer = (choice: StartingPlayerRule) => {
    if (!claimedRef.current || lobby.phase !== 'lobby') return;
    saveFirstPlayerChoice(choice);
    setLobby((l) => ({ ...l, firstPlayer: choice }));
    void claim({ firstPlayer: choice });
  };

  const [importing, setImporting] = useState(false);
  const resolveDecklistText = async () => {
    if (!claimed || !decklistText.trim()) return;
    setImporting(true);
    const expanded = await expandDeckLink(decklistText);
    setImporting(false);
    if (!expanded.ok) {
      setDeckError({ error: 'link', message: expanded.error });
      return;
    }
    // the box now shows the list the link became, so a missing card can be fixed by hand
    if (expanded.fromLink) setDecklistText(expanded.decklistText);
    void claim({ decklistText: expanded.decklistText });
  };

  // the bot count is the room's, like the rules: everyone sees the same stepper
  const pickBots = (count: number) => {
    if (!claimedRef.current || lobby.phase !== 'lobby') return;
    setLobby((l) => ({ ...l, botCount: count, ready: {} }));
    void claim({ botCount: count });
  };

  // "Pronto": the room starts on the last one, so there is no start button
  const toggleReady = (ready: boolean) => {
    if (!claimedRef.current || lobby.phase !== 'lobby') return;
    void claim({ ready });
  };

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(roomInvite);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(tr("Não deu para copiar — copie o link na barra do navegador."));
    }
  };

  const occupiedSeatsList = lobby.occupancy.filter((s) => s.occupied).map((s) => s.seat);
  const occupiedCount = occupiedSeatsList.length;
  // the lobby is idle time: fetch the pictures of the catalog decks already picked (a pasted list stays unknown)
  const labelsKey = lobby.labels.join('|');
  const customKey = Object.keys(lobby.customDecks).join('|');
  useEffect(() => {
    const catalog = (seat: number) => (lobby.customDecks[String(seat)] ? undefined : bundleByName(lobby.labels[seat]));
    const others = lobby.labels.flatMap((_, seat) => (seat === claimed?.seat ? [] : [catalog(seat)]));
    warmDecks(claimed ? catalog(claimed.seat) : undefined, others);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelsKey, customKey, claimed?.seat]);

  const hasDeck = (seat: number) => Number.isInteger(lobby.deckPicks[String(seat)]) || !!lobby.customDecks[String(seat)];
  const allDecksPicked = occupiedSeatsList.every(hasDeck);
  const emptyCount = 4 - occupiedCount;
  const roomBots = lobby.botCount ?? null;
  const botsChosen = play === 'table' ? 0 : roomBots === null ? emptyCount : Math.min(roomBots, emptyCount);
  const tableSize = occupiedCount + botsChosen;
  const isReady = (seat: number) => lobby.ready?.[String(seat)] === true;
  const iAmReady = claimed ? isReady(claimed.seat) : false;
  const waitingFor = occupiedSeatsList.filter((s) => !isReady(s)).length;
  const myDeck = claimed ? lobby.deckPicks[String(claimed.seat)] : undefined;
  const claimedCustomDeck = claimed ? lobby.customDecks[String(claimed.seat)] : undefined;
  const myCustomDeckKey = claimedCustomDeck ? JSON.stringify(claimedCustomDeck) : null;
  const myCustomDeck = myCustomDeckKey !== null && myCustomDeckKey === swappingFrom ? undefined : claimedCustomDeck;

  // Bots take the first empty seats and the table packs seats densely on start
  // (apps/edge/src/lobby.ts `planStart`), so the hue each plinth will have at
  // the table is knowable now: its index among the seats that will play.
  const botSeatsPlanned = SEATS.filter((seat) => !occupiedSeatsList.includes(seat)).slice(0, botsChosen);
  const playingSeats = [...occupiedSeatsList, ...botSeatsPlanned].sort((a, b) => a - b);
  const gameHue = (seat: number): Seat | undefined => {
    const i = playingSeats.indexOf(seat);
    return i < 0 ? undefined : (i as Seat);
  };
  const myHue = claimed ? gameHue(claimed.seat) : undefined;
  const takenBy = new Map(
    Object.entries(lobby.deckPicks)
      .filter(([seat]) => Number(seat) !== claimed?.seat)
      .map(([seat, idx]) => [idx, Number(seat)] as const),
  );
  const catalogBundle = (index: number | null | undefined) =>
    index === null || index === undefined ? undefined : bundleByName(lobby.catalog.find((c) => c.index === index)?.name);
  const myBundle = catalogBundle(myDeck);
  const myArt = myBundle ? deckCard(myBundle).heroArt : artCrop(claimedCustomDeck?.art);
  useEffect(() => {
    onArt?.(myArt);
  }, [myArt, onArt]);
  const viewingBundle = catalogBundle(viewing);
  const locked = lobby.phase !== 'lobby';

  if (expired) {
    return (
      <Frame title={tr("Sala de espera")} onBack={onBack}>
        <p className="banner" role="status">{tr("A sala expirou")}</p>
      </Frame>
    );
  }

  if (inProgress) {
    return (
      <Frame title={tr("Partida em andamento")} subtitle={tr("volte ao seu assento; os outros veem o aviso")} onBack={onBack}>
        {inProgress.length ? (
          <ul className="mydecks">
            {inProgress.map((g) => (
              <li key={g.seat}>
                <button type="button" className="btn-ghost" disabled={claiming} onClick={() => takeOver(g)}>
                  <strong>
                    <Icon icon={Undo2} size={14} /> {tr("Voltar ao assento de {0}", [g.name])}
                  </strong>
                  <span>
                    {g.lost
                      ? tr("fora da partida")
                      : g.connected
                        ? tr("conectado agora")
                        : g.awaySince !== null
                          ? <>{tr("ausente há")}{' '}<AwayFor since={g.awaySince} /></>
                          : tr("ainda não entrou")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="banner">{tr("Não há assento de pessoa para voltar nesta partida.")}</p>
        )}
        {error ? <div className="banner banner--error">{errorMessage(error)}</div> : null}
      </Frame>
    );
  }

  return (
    <Frame title={tr("Sala de espera")} subtitle={`${play === 'table' ? tr("Mesa manual") : tr("Mesa scripted")} · ${tr("todo mundo escolhe um deck e aperta Pronto; a mesa sobe no último")}`} onBack={onBack} width="wide">
      <div className="plinths">
        {SEATS.map((seat) => {
          const row = lobby.occupancy.find((s) => s.seat === seat);
          const occupied = !!row?.occupied;
          const mine = claimed?.seat === seat;
          const label = lobby.labels[seat] ?? '—';
          const name = occupied ? lobby.names?.[String(seat)] : undefined;
          const bot = !occupied && botSeatsPlanned.includes(seat);
          const bundle = occupied ? bundleByName(label) : undefined;
          const custom = occupied && !bundle && label !== '—';
          const art = bundle ? deckCard(bundle).heroArt : custom ? artCrop(lobby.customDecks[String(seat)]?.art) : undefined;
          const ready = occupied && isReady(seat);
          const status = mine
            ? ready ? tr("você · pronto") : tr("você")
            : occupied
              ? ready ? tr("pronto") : tr("na sala")
              : bot ? tr("bot entra aqui") : tr("vazio");
          const state = mine ? 'is-you' : occupied ? 'is-taken' : bot ? 'is-bot' : 'is-empty';
          return (
            <div key={`${seat}-${occupied ? 'in' : 'out'}`} className={`plinth ${state}${ready ? ' is-ready' : ''}`} data-hue={gameHue(seat)}>
              <span className="plinth__art" style={art ? { backgroundImage: `url("${art}")` } : undefined}>
                {!art && (
                  <span className="plinth__glyph">
                    <Icon icon={occupied ? (custom ? ScrollText : UserRound) : bot ? Bot : UserRound} size={26} />
                  </span>
                )}
              </span>
              <span className="plinth__body">
                <span className="plinth__seat">{name ?? `${tr("Assento")} ${seat}`}</span>
                <span className="plinth__deck">{occupied ? (label === '—' ? tr("escolhendo deck…") : label) : bot ? 'LinearBot' : tr("aguardando")}</span>
                <span className="plinth__status">
                  {ready ? <Icon icon={Check} size={12} /> : null}
                  {status}
                </span>
              </span>
            </div>
          );
        })}
      </div>

      <div className="waiting__bar">
        <button type="button" className={`invitechip${copied ? ' is-copied' : ''}`} onClick={() => void copyInvite()} title={roomInvite}>
          <Icon icon={copied ? Check : Link2} size={15} />
          {copied ? tr("Convite copiado") : tr("Copiar convite da sala")}
        </button>
        {play === 'table' ? null : (
        <div className="stepper" aria-label="Bots">
          <span className="stepper__label">Bots</span>
          <button type="button" className="stepper__btn" disabled={locked || claiming || !claimed || botsChosen <= 0} onClick={() => pickBots(botsChosen - 1)} aria-label={tr("menos um bot")}>
            <Icon icon={Minus} size={14} />
          </button>
          <span className="stepper__value">{botsChosen}</span>
          <button type="button" className="stepper__btn" disabled={locked || claiming || !claimed || botsChosen >= emptyCount} onClick={() => pickBots(botsChosen + 1)} aria-label={tr("mais um bot")}>
            <Icon icon={Plus} size={14} />
          </button>
        </div>
        )}
        <button
          type="button"
          className={`${iAmReady ? 'btn-ghost' : 'btn-hero'} waiting__start`}
          aria-pressed={iAmReady}
          onClick={() => toggleReady(!iAmReady)}
          disabled={claiming || locked || !claimed || !hasDeck(claimed.seat)}
          title={
            !claimed || !hasDeck(claimed.seat)
              ? tr("Escolha um deck primeiro")
              : iAmReady
                ? tr("Toque para desfazer o Pronto")
                : undefined
          }
        >
          <Icon icon={iAmReady ? Check : Play} size={16} />
          {locked
            ? tr("Subindo…")
            : !iAmReady
              ? tr("Pronto ({0} jogador{1})", [tableSize, tableSize === 1 ? '' : 'es'])
              : waitingFor > 0
                ? tr("Esperando {0} de {1}", [waitingFor, occupiedCount])
                : tableSize < 2
                  ? tr("Esperando mais alguém")
                  : !allDecksPicked
                    ? tr("Esperando os decks")
                    : tr("Subindo…")}
        </button>
      </div>

      <details className="matchopts matchopts--bare">
        <summary>
          <Icon icon={SlidersHorizontal} size={14} />{tr("Regras e quem começa")}<span className="matchopts__peek">
            {play === 'table' ? tr("mesa à mão") : tr("scriptada")} · {firstPlayer === 'd20' ? tr("d20 decide") : tr("o app sorteia")}
          </span>
        </summary>
        <div className="matchopts__body">
          <PlayModePicker value={play} onChange={pickPlay} />
          <FirstPlayerPicker value={firstPlayer} onChange={pickFirstPlayer} />
        </div>
      </details>

      {claimed ? (
        <div className={`waiting__nickname${askNickname && !nickname ? ' is-asking' : ''}`}>
          <NicknameField
            label={tr("Como você quer aparecer na mesa?")}
            hint={nickname ? tr("Fica guardado neste aparelho.") : tr("Sem apelido, você aparece pelo nome do deck.")}
            autoFocus={askNickname && !nickname}
            onSave={() => {
              if (claimedRef.current && lobby.phase === 'lobby') void claim();
            }}
          />
        </div>
      ) : null}

      {claimed ? (
        <div className="waiting__deck">
          {myCustomDeck ? (
            <div className="customdeck">
              <span className="customdeck__icon">
                <Icon icon={ScrollText} size={22} />
              </span>
              <span className="customdeck__body">
                <strong>{myCustomDeck.name}</strong>
                <span>
                  {play === 'table' ? tr("{0} cartas", [myCustomDeck.stats.total]) : `${myCustomDeck.stats.total} ${tr("cartas ·")} ${myCustomDeck.stats.scripted} ${tr("scriptadas")}`}</span>
                {myCustomDeck.commanders === 0 ? (
                  <span className="customdeck__warn">{tr("Sem comandante: confira o formato da lista e cole de novo.")}</span>
                ) : null}
              </span>
              <button
                type="button"
                className="btn-ghost"
                disabled={claiming || locked}
                onClick={() => {
                  setSwappingFrom(myCustomDeckKey);
                  setDeckMode('catalog');
                  setDecklistText('');
                  setDeckError(null);
                }}
              >{tr("Trocar")}</button>
            </div>
          ) : (
            <>
              <div className="segmented" role="tablist">
                <button type="button" role="tab" aria-selected={deckMode === 'catalog'} className={deckMode === 'catalog' ? 'is-on' : ''} disabled={locked} onClick={() => setDeckMode('catalog')}>{tr("Escolher da lista")}</button>
                <button type="button" role="tab" aria-selected={deckMode === 'paste'} className={deckMode === 'paste' ? 'is-on' : ''} disabled={locked} onClick={() => setDeckMode('paste')}>{tr("Colar decklist")}</button>
                {myDecks.length ? (
                  <button type="button" role="tab" aria-selected={deckMode === 'mine'} className={deckMode === 'mine' ? 'is-on' : ''} disabled={locked} onClick={() => setDeckMode('mine')}>{tr("Meus decks")}</button>
                ) : null}
              </div>
              {deckMode === 'catalog' ? (
                lobby.catalog.length ? (
                  <div className="deckgallery deckgallery--compact">
                    {lobby.catalog.map((opt) => {
                      const bundle = bundleByName(opt.name);
                      const card = bundle
                        ? deckCard(bundle)
                        : { name: opt.name, commanderNames: [], colorIdentity: [], stats: opt.stats ?? { total: 0, distinct: 0, scripted: 0, unscripted: 0 } };
                      const owner = takenBy.get(opt.index);
                      return (
                        <DeckTile
                          key={opt.index}
                          card={card}
                          hue={myHue}
                          selected={myDeck === opt.index}
                          taken={owner === undefined ? undefined : { hue: gameHue(owner), get label() { return tr("assento {0}", [owner]); } }}
                          disabled={claiming || locked}
                          onSelect={() => pickDeck(opt.index)}
                          onView={bundle ? () => setViewing(opt.index) : undefined}
                          scripted={play !== 'table'}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <p className="banner">{tr("Carregando os decks…")}</p>
                )
              ) : deckMode === 'mine' ? (
                <div className="deckgallery deckgallery--compact">
                  {myDecks.map((d) => (
                    <DeckTile
                      key={d.id}
                      card={buildDeckCard(d)}
                      hue={myHue}
                      disabled={claiming || locked}
                      onSelect={() => void claim({ decklistText: toDecklistText(d) })}
                      scripted={false}
                    />
                  ))}
                </div>
              ) : (
                <div className="pastedeck">
                  <textarea
                    className="field-input pastedeck__text"
                    rows={8}
                    value={decklistText}
                    disabled={claiming || locked}
                    onChange={(e) => setDecklistText(e.target.value)}
                    placeholder={tr("1 Nome do comandante\n\n1 Sol Ring\n1 Arcane Signet\n...")}
                    aria-label={tr("Sua decklist (assento {0})", [claimed.seat])}
                  />
                  <DecklistFormats />
                  <div className="pastedeck__foot">
                    <span className="pastedeck__hint">{tr("Export do Moxfield/Archidekt com (SET) número traz a arte daquela impressão.")}</span>
                    <button type="button" className="btn-hero" disabled={claiming || importing || locked || !decklistText.trim()} onClick={() => void resolveDecklistText()}>
                      {importing ? tr("Importando…") : claiming ? tr("Resolvendo…") : tr("Resolver decklist")}
                    </button>
                  </div>
                </div>
              )}
              {deckError ? (
                <div className="banner banner--error">
                  {deckError.error === 'missing' && deckError.missing ? (
                    <>{tr("Cartas não encontradas:")}<ul className="pastedeck__missing">
                        {deckError.missing.map((name) => (
                          <li key={name}>{name}</li>
                        ))}
                      </ul>
                    </>
                  ) : deckError.error === 'link' && deckError.message ? (
                    deckError.message
                  ) : deckError.error === 'unconfigured' ? (
                    tr("Import de decklist não está configurado nesta implantação.")
                  ) : deckError.error === 'empty' ? (
                    tr("Decklist vazia.")
                  ) : deckError.error === 'too-large' ? (
                    tr("A lista passa de 120 cartas; um deck de Commander tem 100. Confira as quantidades ou se colou a coleção inteira.")
                  ) : (
                    tr("Não deu pra resolver a decklist.")
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <p className="banner">{claiming ? tr("Entrando na sala…") : tr("Atribuindo assento…")}</p>
      )}

      {error ? <div className="banner banner--error">{errorMessage(error)}</div> : null}
      {viewingBundle ? <DeckViewer bundle={viewingBundle} onClose={() => setViewing(null)} /> : null}
    </Frame>
  );
}
