/**
 * Online waiting room (V1.2.1 I2): auto-seat on join, mini deck picker from the
 * seven scripted Commander bundles, start fills empty seats with LinearBots.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { edgeHttpError } from '../game/edgeHttp';
import {
  buildClientInvite,
  loadClaimedSeat,
  saveClaimedSeat,
  type ClaimedSeat,
} from '../game/onlineInvite';
import { SEATS } from '../game/setup';
import type { TableSource } from '../game/useTable';

export type BundleOption = {
  index: number;
  name: string;
  stats?: { total: number; distinct: number; scripted: number; unscripted: number };
};

export type LobbyState = {
  phase: 'lobby' | 'playing';
  labels: string[];
  botSeats: number[];
  occupancy: { seat: number; occupied: boolean }[];
  catalog: BundleOption[];
  deckPicks: Record<string, number>;
  seatMap?: Record<string, number> | null;
  playerCount?: number | null;
};

const POLL_MS = 4_000;

async function edgeFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { credentials: 'same-origin', ...init });
}

function accessError(res: Response): string | null {
  return edgeHttpError(res);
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
  roomId,
  lobbyToken,
  preferSeat,
  onJoin,
  onBack,
}: {
  edgeUrl: string;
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
  });
  const [claimed, setClaimed] = useState<ClaimedSeat | null>(() => loadClaimedSeat(roomId));
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  /** null = follow empty seats (fill all); otherwise 0..empty */
  const [botCount, setBotCount] = useState<number | null>(null);
  const joined = useRef(false);
  const autoClaimed = useRef(false);

  const roomInvite = buildClientInvite(window.location.origin, window.location.pathname, roomId, lobbyToken);
  const roomApi = `${edgeUrl}/rooms/${roomId}`;

  const remember = (next: ClaimedSeat) => {
    saveClaimedSeat(roomId, next);
    setClaimed(next);
  };

  const enterTable = useCallback(
    (mine: ClaimedSeat) => {
      if (joined.current) return;
      joined.current = true;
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
        labels: data.labels ?? SEATS.map(() => '—'),
        seatMap: data.seatMap ?? null,
        playerCount: data.playerCount ?? null,
      });
      const mine = join ?? claimed;
      if (data.phase === 'playing' && mine) {
        const resolved = withGameSeat(mine, data.seatMap);
        remember(resolved);
        enterTable(resolved);
      }
    },
    [claimed, enterTable],
  );

  const pull = useCallback(async () => {
    const q = new URLSearchParams({ lobby: lobbyToken });
    if (claimed) {
      q.set('seat', String(claimed.seat));
      q.set('token', claimed.token);
    }
    const res = await edgeFetch(`${roomApi}?${q}`);
    const denied = accessError(res);
    if (denied) {
      setError(denied);
      return;
    }
    if (!res.ok) {
      setError(res.status === 404 ? 'Sala não encontrada ou já expirou.' : `Falha ao ler a sala (${res.status}).`);
      return;
    }
    const data = (await res.json()) as LobbyState;
    setError(null);
    applyLobby(data);
  }, [applyLobby, claimed, lobbyToken, roomApi]);

  const claim = useCallback(
    async (opts: { seat?: Seat; prefer?: Seat; deckIndex?: number } = {}) => {
      setClaiming(true);
      setError(null);
      try {
        const res = await edgeFetch(`${roomApi}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lobbyToken,
            token: claimed?.token,
            seat: opts.seat,
            prefer: opts.prefer,
            deckIndex: opts.deckIndex,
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
                : 'Não foi possível sentar agora.',
          );
          void pull();
          return null;
        }
        if (!res.ok) {
          setError(`Não foi possível sentar (${res.status}).`);
          return null;
        }
        const data = (await res.json()) as ClaimedSeat & { deckIndex?: number | null };
        const next = { seat: data.seat, token: data.token, url: data.url };
        remember(next);
        void pull();
        return next;
      } finally {
        setClaiming(false);
      }
    },
    [claimed?.token, lobbyToken, pull, roomApi],
  );

  useEffect(() => {
    void pull();
    const id = window.setInterval(() => void pull(), POLL_MS);
    return () => window.clearInterval(id);
  }, [pull]);

  useEffect(() => {
    if (autoClaimed.current || loadClaimedSeat(roomId)) {
      autoClaimed.current = true;
      return;
    }
    autoClaimed.current = true;
    void claim({ prefer: preferSeat }).then((next) => {
      if (!next) autoClaimed.current = false;
    });
  }, [claim, preferSeat, roomId]);

  const pickDeck = (deckIndex: number) => {
    if (!claimed) return;
    void claim({ seat: claimed.seat, deckIndex });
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
        body: JSON.stringify({ lobbyToken, botCount: bots }),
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

  const occupiedCount = lobby.occupancy.filter((s) => s.occupied).length;
  const emptyCount = 4 - occupiedCount;
  const botsChosen = botCount === null ? emptyCount : Math.min(botCount, emptyCount);
  const tableSize = occupiedCount + botsChosen;
  const canStart = tableSize >= 2 && (occupiedCount > 0 || !!claimed);
  const myDeck = claimed ? lobby.deckPicks[String(claimed.seat)] : undefined;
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
        >
          {starting ? 'Subindo…' : `Começar (${tableSize} jogador${tableSize === 1 ? '' : 'es'})`}
        </button>
        <button type="button" onClick={onBack}>
          Voltar
        </button>
      </div>

      {claimed ? (
        <label className="networkjoin__field waiting__deck">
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
              <div className="waiting__seat-actions">
                {mine || occupied || !claimed ? null : (
                  <button
                    type="button"
                    disabled={claiming}
                    onClick={() => void claim({ seat })}
                  >
                    Trocar pra cá
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {error ? <div className="networkjoin__error">{error}</div> : null}
    </>
  );
}
