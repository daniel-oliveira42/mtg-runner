/**
 * Join an online waiting room (`?room=&lobby=`, ADR-043 I2) or reconnect
 * straight to a seat with a `wss://…?seat=&token=` link. HTTP goes via
 * same-origin `/api/edge` on Pages; Access OTP still gates the Pages app
 * (and optionally the Worker via service token). LAN (`ws://ip:port`,
 * `pnpm host`) was removed in I0 (ADR-054) — online is the only transport now.
 */
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { edgeHttpBase, edgeWorkerUrl } from '../game/edgeBase';
import { edgeHttpError } from '../game/edgeHttp';
import { buildClientInvite, parseOnlineInvite, type LobbyInvite } from '../game/onlineInvite';
import type { TableSource } from '../game/useTable';
import { parseSeedInput, SeedField } from './SeedField';
import { WaitingRoom } from './WaitingRoom';

export function NetworkJoin({
  onJoin,
  onBack,
  initial,
  initialInvite,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** pre-fills the invite field after a drop (V1.2 passo 4) — same link, no retyping */
  initial?: { url: string; seat: Seat };
  /** deep link `?room=&lobby=` (I2) */
  initialInvite?: LobbyInvite | null;
}) {
  const workerUrl = edgeWorkerUrl();
  const httpBase = edgeHttpBase();
  const onlineReady = Boolean(workerUrl && httpBase);

  const [invite, setInvite] = useState(initial?.url ?? '');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seedText, setSeedText] = useState('');
  const [seedError, setSeedError] = useState<string | null>(null);
  const [room, setRoom] = useState<{
    roomId: string;
    lobbyToken: string;
    preferSeat?: Seat;
  } | null>(
    initialInvite
      ? {
          roomId: initialInvite.roomId,
          lobbyToken: initialInvite.lobby,
          preferSeat: initialInvite.seat,
        }
      : null,
  );

  const joinInvite = () => {
    const trimmed = invite.trim();
    if (!trimmed) return;
    const parsed = parseOnlineInvite(trimmed);
    if (!parsed) {
      setError('Convite inválido — cole o link da sala (?room=&lobby=) ou um wss com assento+token.');
      return;
    }
    if (parsed.kind === 'lobby') {
      if (!onlineReady) {
        setError('VITE_EDGE_URL não configurada neste build.');
        return;
      }
      setError(null);
      setRoom({
        roomId: parsed.roomId,
        lobbyToken: parsed.lobby,
        preferSeat: parsed.seat,
      });
      return;
    }
    onJoin({ mode: 'network', url: parsed.url, seat: parsed.seat });
  };

  const createRoom = async () => {
    if (!onlineReady) {
      setError('VITE_EDGE_URL não configurada neste build.');
      return;
    }
    const seed = parseSeedInput(seedText);
    if (seed === 'invalid') {
      setSeedError('Use só números, ou deixe vazia.');
      return;
    }
    setSeedError(null);
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${httpBase}/rooms`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(seed === undefined ? {} : { seed }),
      });
      const denied = edgeHttpError(res);
      if (denied) {
        setError(denied);
        return;
      }
      if (!res.ok) {
        setError(
          `Falha ao criar sala (${res.status}). Confira o proxy /api/edge (EDGE_URL + service token ou EDGE_PROXY_SECRET no Pages).`,
        );
        return;
      }
      const data = (await res.json()) as {
        roomId: string;
        lobbyToken: string;
      };
      const clientInvite = buildClientInvite(
        window.location.origin,
        window.location.pathname,
        data.roomId,
        data.lobbyToken,
      );
      window.history.replaceState(null, '', clientInvite);
      setRoom({
        roomId: data.roomId,
        lobbyToken: data.lobbyToken,
      });
    } catch {
      setError(
        'Não alcançou o edge via /api/edge. No Pages: EDGE_URL + CF_ACCESS_CLIENT_ID/SECRET (service token) ' +
          'ou remova Access do Worker e use EDGE_PROXY_SECRET. Redeploy do Pages depois do env.',
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="deckpicker">
      <div className={`deckpicker__panel${room ? ' deckpicker__panel--waiting' : ''}`}>
        {room && onlineReady ? (
          <WaitingRoom
            edgeUrl={httpBase}
            workerUrl={workerUrl}
            roomId={room.roomId}
            lobbyToken={room.lobbyToken}
            preferSeat={room.preferSeat}
            onJoin={onJoin}
            onBack={() => {
              setRoom(null);
              setError(null);
              window.history.replaceState(null, '', window.location.pathname);
            }}
          />
        ) : (
          <>
            <div className="deckpicker__title">Jogar online</div>
            {onlineReady ? (
              <>
                <p className="networkjoin__hint">
                  HTTP passa pelo proxy same-origin (<code>/api/edge</code>). WebSocket usa{' '}
                  <a href={workerUrl} target="_blank" rel="noreferrer">
                    {workerUrl}
                  </a>
                  . Access no Pages; no Worker use service token no proxy (ou secret se o Access do
                  Worker foi removido).
                </p>
                <SeedField
                  value={seedText}
                  error={seedError}
                  onChange={(raw) => {
                    setSeedText(raw);
                    setSeedError(null);
                  }}
                />
                <div className="networkjoin__actions">
                  <button className="btn--primary" onClick={() => void createRoom()} disabled={creating}>
                    {creating ? 'Criando…' : 'Criar sala'}
                  </button>
                </div>
              </>
            ) : (
              <p className="networkjoin__hint">
                VITE_EDGE_URL não configurada neste build — só dá pra entrar com um link de convite.
              </p>
            )}
            <label className="networkjoin__field">
              Convite da sala ou link de assento
              <input
                className="networkjoin__input"
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && joinInvite()}
                placeholder="cole o convite (?room=…&lobby=…) ou um wss com seat+token"
              />
            </label>
            <div className="networkjoin__actions">
              <button className="btn--primary" onClick={joinInvite} disabled={!invite.trim()}>
                Entrar com convite
              </button>
              <button onClick={onBack}>Voltar</button>
            </div>
            {error ? <p className="networkjoin__error">{error}</p> : null}
          </>
        )}
      </div>
    </main>
  );
}
