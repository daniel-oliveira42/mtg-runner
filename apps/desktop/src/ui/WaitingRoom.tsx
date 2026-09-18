/**
 * Online waiting room (V1.2.1 I2): auto-seat on join, mini deck picker from the
 * seven scripted Commander bundles, start fills empty seats with LinearBots.
 * Presence and lobby state arrive over a hibernatable WebSocket (no HTTP poll).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Seat, StartingPlayerRule } from '@mtg-runner/engine';
import { edgeHttpError } from '../game/edgeHttp';
import {
  buildClientInvite,
  loadClaimedSeat,
  saveClaimedSeat,
  type ClaimedSeat,
} from '../game/onlineInvite';
import { SEATS } from '../game/setup';
import type { TableSource } from '../game/useTable';
import { FirstPlayerPicker, loadFirstPlayerChoice, saveFirstPlayerChoice } from './FirstPlayerPicker';

export type BundleOption = {
  index: number;
  name: string;
  stats?: { total: number; distinct: number; scripted: number; unscripted: number };
};

export type CustomDeckStats = { name: string; stats: NonNullable<BundleOption['stats']> };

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
};

type DeckError = { error: string; missing?: string[] };

const RECONNECT_MS = 1_500;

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
  onJoin,
  onBack,
}: {
  /** same-origin `/api/edge` base for claim/start */
  edgeUrl: string;
  /** Worker origin (`VITE_EDGE_URL`) for lobby WebSocket */
  workerUrl: string;
  roomId: string;
  lobbyToken: string;
  /** optional seat hint from invite (?seat=); taken if free, else first free */
  preferSeat?: Seat;
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
}) {
  const [lobby, setLobby] = useState<LobbyState>({
    phase: 'lobby',
    labels: SEATS.map(() => '—'),
    botSeats: [],
    occupancy: SEATS.map((seat) => ({ seat, occupied: false })),
    catalog: [],
    deckPicks: {},
    customDecks: {},
  });
  const [claimed, setClaimed] = useState<ClaimedSeat | null>(() => loadClaimedSeat(roomId));
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  // ADR-054: "colar decklist" is a second way to pick a deck, alongside the catalog <select>.
  const [deckMode, setDeckMode] = useState<'catalog' | 'paste'>('catalog');
  const [decklistText, setDecklistText] = useState('');
  const [deckError, setDeckError] = useState<DeckError | null>(null);
  /** null = follow empty seats (fill all); otherwise 0..empty */
  const [botCount, setBotCount] = useState<number | null>(null);
  // ADR-051: same idea as Bots — whoever presses "Começar" is the host for this choice too.
  const [firstPlayer, setFirstPlayer] = useState<StartingPlayerRule>(loadFirstPlayerChoice);
  const pickFirstPlayer = (choice: StartingPlayerRule) => {
    setFirstPlayer(choice);
    saveFirstPlayerChoice(choice);
  };
  const joined = useRef(false);
  const autoClaimed = useRef(false);
  const claimedRef = useRef<ClaimedSeat | null>(claimed);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const intentionalClose = useRef(false);

  const roomInvite = buildClientInvite(window.location.origin, window.location.pathname, roomId, lobbyToken);
  const roomApi = `${edgeUrl}/rooms/${roomId}`;

  const remember = (next: ClaimedSeat) => {
    claimedRef.current = next;
    saveClaimedSeat(roomId, next);
    setClaimed(next);
  };

  const enterTable = useCallback(
    (mine: ClaimedSeat) => {
      if (joined.current) return;
      joined.current = true;
      intentionalClose.current = true;
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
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
        address: mine.url,
      });
    },
    [onJoin],
  );

  const applyLobby = useCallback(
    (data: LobbyState, join?: ClaimedSeat | null) => {
      setLobby({
        ...data,
        catalog: data.catalog ?? [],
        deckPicks: data.deckPicks ?? {},
        customDecks: data.customDecks ?? {},
        labels: data.labels ?? SEATS.map(() => '—'),
        seatMap: data.seatMap ?? null,
        playerCount: data.playerCount ?? null,
      });
      const mine = join ?? claimedRef.current;
      if (data.phase === 'playing' && mine) {
        const resolved = withGameSeat(mine, data.seatMap);
        remember(resolved);
        enterTable(resolved);
      }
    },
    [enterTable],
  );

  const connectLobbyWs = useCallback(
    (mine: ClaimedSeat) => {
      if (joined.current || intentionalClose.current) return;
      if (!workerUrl) {
        setError('VITE_EDGE_URL não configurada neste build.');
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
        if (reconnectTimer.current !== null) window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = window.setTimeout(() => {
          reconnectTimer.current = null;
          const still = claimedRef.current;
          if (still && !joined.current && !intentionalClose.current) connectLobbyWs(still);
        }, RECONNECT_MS);
      };
    },
    [applyLobby, roomId, workerUrl],
  );

  const claim = useCallback(
    async (opts: { prefer?: Seat; deckIndex?: number; decklistText?: string } = {}) => {
      setClaiming(true);
      setError(null);
      setDeckError(null);
      try {
        const res = await edgeFetch(`${roomApi}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lobbyToken,
            token: claimedRef.current?.token,
            prefer: opts.prefer,
            deckIndex: opts.deckIndex,
            decklistText: opts.decklistText,
          }),
        });
        const denied = accessError(res);
        if (denied) {
          setError(denied);
          return null;
        }
        if (res.status === 409) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setError(
            body.error === 'full'
              ? 'Sala cheia — os quatro assentos já estão ocupados.'
              : body.error === 'taken'
                ? 'Esse assento já está ocupado.'
                : body.error === 'fixed-seat'
                  ? 'Seu assento já está fixo nesta sala.'
                  : 'Não foi possível sentar agora.',
          );
          return null;
        }
        if (res.status === 422) {
          const body = (await res.json().catch(() => ({}))) as { deckError?: DeckError };
          setDeckError(
            body.deckError ?? { error: 'não deu pra resolver a decklist' },
          );
          return null;
        }
        if (!res.ok) {
          setError(`Não foi possível sentar (${res.status}).`);
          return null;
        }
        const data = (await res.json()) as ClaimedSeat & { deckIndex?: number | null };
        const next = { seat: data.seat, token: data.token, url: data.url };
        remember(next);
        const open = socketRef.current?.readyState === WebSocket.OPEN;
        if (!open) connectLobbyWs(next);
        return next;
      } finally {
        setClaiming(false);
      }
    },
    [connectLobbyWs, lobbyToken, roomApi],
  );

  useEffect(() => {
    intentionalClose.current = false;
    const existing = loadClaimedSeat(roomId);
    if (existing) {
      claimedRef.current = existing;
      setClaimed(existing);
      // Reload of a room that already started: the lobby WebSocket would be
      // routed to the game side and never push a `lobby` message, so the state
      // comes over HTTP once and `applyLobby` walks straight into the table.
      void edgeFetch(`${roomApi}?lobby=${encodeURIComponent(lobbyToken)}`)
        .then((res) => (res.ok ? (res.json() as Promise<LobbyState>) : null))
        .then((state) => {
          if (intentionalClose.current || joined.current) return;
          if (state) applyLobby(state, existing);
          if (!joined.current) connectLobbyWs(existing);
        })
        .catch(() => {
          if (!intentionalClose.current && !joined.current) connectLobbyWs(existing);
        });
      autoClaimed.current = true;
    } else if (!autoClaimed.current) {
      autoClaimed.current = true;
      void claim({ prefer: preferSeat }).then((next) => {
        if (!next) autoClaimed.current = false;
      });
    }
    return () => {
      intentionalClose.current = true;
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      try {
        socketRef.current?.close();
      } catch {
        /* ignore */
      }
      socketRef.current = null;
    };
  }, [applyLobby, claim, connectLobbyWs, lobbyToken, preferSeat, roomApi, roomId]);

  const pickDeck = (deckIndex: number) => {
    if (!claimed) return;
    void claim({ deckIndex });
  };

  const resolveDecklistText = () => {
    if (!claimed || !decklistText.trim()) return;
    void claim({ decklistText });
  };

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const empty = 4 - lobby.occupancy.filter((s) => s.occupied).length;
      const bots = botCount === null ? empty : Math.min(botCount, empty);
      const res = await edgeFetch(`${roomApi}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lobbyToken, botCount: bots, firstPlayer }),
      });
      const denied = accessError(res);
      if (denied) {
        setError(denied);
        return;
      }
      if (res.status === 400) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          body.error?.includes('two players')
            ? 'Precisa de pelo menos 2 jogadores (pessoas + bots).'
            : body.error?.includes('occupied')
              ? 'Alguém precisa estar na sala antes de começar.'
              : body.error === 'invalid botCount'
                ? 'Quantidade de bots inválida.'
                : body.error === 'need-decks'
                  ? 'Todo mundo na sala precisa escolher um deck.'
                  : 'Não deu para começar com essa configuração.',
        );
        return;
      }
      if (!res.ok) {
        setError(`Falha ao começar (${res.status}).`);
        return;
      }
      const data = (await res.json()) as LobbyState;
      applyLobby(data, claimed);
    } finally {
      setStarting(false);
    }
  };

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(roomInvite);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Não deu para copiar — copie o link na barra do navegador.');
    }
  };

  const occupiedSeatsList = lobby.occupancy.filter((s) => s.occupied).map((s) => s.seat);
  const occupiedCount = occupiedSeatsList.length;
  const hasDeck = (seat: number) => Number.isInteger(lobby.deckPicks[String(seat)]) || !!lobby.customDecks[String(seat)];
  const allDecksPicked = occupiedSeatsList.every(hasDeck);
  const emptyCount = 4 - occupiedCount;
  const botsChosen = botCount === null ? emptyCount : Math.min(botCount, emptyCount);
  const tableSize = occupiedCount + botsChosen;
  const canStart = tableSize >= 2 && (occupiedCount > 0 || !!claimed) && allDecksPicked;
  const myDeck = claimed ? lobby.deckPicks[String(claimed.seat)] : undefined;
  const myCustomDeck = claimed ? lobby.customDecks[String(claimed.seat)] : undefined;
  const takenDecks = new Set(
    Object.entries(lobby.deckPicks)
      .filter(([seat]) => Number(seat) !== claimed?.seat)
      .map(([, idx]) => idx),
  );

  return (
    <>
      <div className="deckpicker__title">Sala de espera</div>
      <p className="networkjoin__hint">
        Você recebe um assento ao entrar. Escolha seu deck e quantos bots entram (pode ser zero).
        O convite é um só; a mesa sobe com pessoas + bots (mínimo 2).
      </p>
      <FirstPlayerPicker value={firstPlayer} onChange={pickFirstPlayer} />
      <div className="waiting__toolbar">
        <button type="button" className="btn--primary" onClick={() => void copyInvite()}>
          {copied ? 'Convite copiado' : 'Copiar convite da sala'}
        </button>
        <label className="waiting__bots">
          Bots
          <select
            className="networkjoin__input waiting__bots-select"
            value={botsChosen}
            disabled={lobby.phase !== 'lobby'}
            onChange={(e) => setBotCount(Number(e.target.value))}
          >
            {Array.from({ length: emptyCount + 1 }, (_, n) => (
              <option key={n} value={n}>
                {n}
                {n === 0 ? ' (só gente)' : ''}
                {occupiedCount + n < 2 ? ' — falta jogador' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void start()}
          disabled={starting || claiming || !canStart}
          title={!allDecksPicked ? 'Todo mundo na sala precisa escolher um deck' : undefined}
        >
          {starting ? 'Subindo…' : `Começar (${tableSize} jogador${tableSize === 1 ? '' : 'es'})`}
        </button>
        <button type="button" onClick={onBack}>
          Voltar
        </button>
      </div>

      {claimed ? (
        <div className="waiting__deck">
          {myCustomDeck ? (
            <div className="networkjoin__field">
              Seu deck (assento {claimed.seat})
              <div>
                {myCustomDeck.name} · {myCustomDeck.stats.scripted} scriptadas
                <button
                  type="button"
                  disabled={claiming || lobby.phase !== 'lobby'}
                  onClick={() => {
                    setDeckMode('catalog');
                    setDecklistText('');
                    setDeckError(null);
                  }}
                >
                  trocar
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="networkjoin__tabs">
                <button
                  type="button"
                  className={deckMode === 'catalog' ? 'btn--primary' : ''}
                  disabled={lobby.phase !== 'lobby'}
                  onClick={() => setDeckMode('catalog')}
                >
                  Escolher da lista
                </button>
                <button
                  type="button"
                  className={deckMode === 'paste' ? 'btn--primary' : ''}
                  disabled={lobby.phase !== 'lobby'}
                  onClick={() => setDeckMode('paste')}
                >
                  Colar decklist
                </button>
              </div>
              {deckMode === 'catalog' ? (
                <label className="networkjoin__field">
                  Seu deck (assento {claimed.seat})
                  <select
                    className="networkjoin__input"
                    value={myDeck ?? ''}
                    disabled={claiming || lobby.phase !== 'lobby'}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isInteger(v)) pickDeck(v);
                    }}
                  >
                    <option value="" disabled>
                      {lobby.catalog.length ? 'Escolha um deck…' : 'Carregando…'}
                    </option>
                    {lobby.catalog.map((opt) => (
                      <option key={opt.index} value={opt.index} disabled={takenDecks.has(opt.index)}>
                        {opt.name}
                        {opt.stats ? ` · ${opt.stats.scripted} scriptadas` : ''}
                        {takenDecks.has(opt.index) ? ' (ocupado)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="networkjoin__field">
                  Sua decklist (assento {claimed.seat})
                  <textarea
                    className="networkjoin__input"
                    rows={6}
                    value={decklistText}
                    disabled={claiming || lobby.phase !== 'lobby'}
                    onChange={(e) => setDecklistText(e.target.value)}
                    placeholder={'// commander\n1 Nome do comandante\n// deck\n1 Sol Ring\n...'}
                  />
                  <button
                    type="button"
                    className="btn--primary"
                    disabled={claiming || lobby.phase !== 'lobby' || !decklistText.trim()}
                    onClick={resolveDecklistText}
                  >
                    {claiming ? 'Resolvendo…' : 'Resolver decklist'}
                  </button>
                  {deckError ? (
                    <div className="networkjoin__error">
                      {deckError.error === 'missing' && deckError.missing
                        ? `Cartas não encontradas: ${deckError.missing.join(', ')}`
                        : deckError.error === 'unconfigured'
                          ? 'Import de decklist não está configurado nesta implantação.'
                          : deckError.error === 'empty'
                            ? 'Decklist vazia.'
                            : 'Não deu pra resolver a decklist.'}
                    </div>
                  ) : null}
                </label>
              )}
            </>
          )}
        </div>
      ) : (
        <p className="networkjoin__hint">{claiming ? 'Sentando…' : 'Atribuindo assento…'}</p>
      )}

      <div className="waiting__seats">
        {SEATS.map((seat) => {
          const row = lobby.occupancy.find((s) => s.seat === seat);
          const occupied = !!row?.occupied;
          const mine = claimed?.seat === seat;
          const label = lobby.labels[seat] ?? '—';
          return (
            <div
              key={seat}
              className={`waiting__seat${mine ? ' is-you' : occupied ? ' is-taken' : ''}`}
            >
              <div className="waiting__seat-info">
                <div className="waiting__seat-name">
                  Assento {seat}
                  {mine ? ' · você' : ''}
                </div>
                <div className="waiting__seat-deck">{label}</div>
              </div>
              <div className="waiting__seat-status">{mine ? 'você' : occupied ? 'ocupado' : 'vazio'}</div>
            </div>
          );
        })}
      </div>
      {error ? <div className="networkjoin__error">{error}</div> : null}
    </>
  );
}
