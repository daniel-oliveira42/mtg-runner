/**
 * Join an online waiting room (`?room=&lobby=`, ADR-043 I2) or reconnect
 * straight to a seat with a `wss://…?seat=&token=` link. HTTP goes via
 * same-origin `/api/edge` on Pages; Access OTP still gates the Pages app
 * (and optionally the Worker via service token). LAN (`ws://ip:port`,
 * `pnpm host`) was removed in I0 (ADR-056) — online is the only transport now.
 */
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { edgeHttpBase, edgeWorkerUrl } from '../game/edgeBase';
import { edgeHttpError } from '../game/edgeHttp';
import { buildClientInvite, parseOnlineInvite, type LobbyInvite } from '../game/onlineInvite';
import type { TableSource } from '../game/useTable';
import { DoorOpen, SlidersHorizontal, Ticket } from 'lucide-react';
import { parseSeedInput, SeedField } from './SeedField';
import { WaitingRoom } from './WaitingRoom';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';

export function NetworkJoin({
  onJoin,
  onBack,
  initial,
  initialInvite,
  onArt,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** pre-fills the invite field after a drop (V1.2 passo 4) — same link, no retyping */
  initial?: { url: string; seat: Seat };
  /** deep link `?room=&lobby=` (I2) */
  initialInvite?: LobbyInvite | null;
  /** the waiting room puts your pick's commander on the stage */
  onArt?: (art: string | undefined) => void;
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

  const leaveRoom = () => {
    setRoom(null);
    setError(null);
    onArt?.(undefined);
    window.history.replaceState(null, '', window.location.pathname);
  };

  if (room && onlineReady) {
    return (
      <WaitingRoom
        edgeUrl={httpBase}
        workerUrl={workerUrl}
        roomId={room.roomId}
        lobbyToken={room.lobbyToken}
        preferSeat={room.preferSeat}
        onJoin={onJoin}
        onBack={leaveRoom}
        onArt={onArt}
      />
    );
  }

  return (
    <Frame title="Jogar online" subtitle="uma sala por partida, um convite pra todo mundo" onBack={onBack} width="normal">
      <div className="joincards">
        <section className="joincard">
          <span className="joincard__icon">
            <Icon icon={DoorOpen} size={22} />
          </span>
          <h2 className="joincard__title">Criar sala</h2>
          <p className="joincard__hint">Você recebe o convite e escolhe quantos bots completam a mesa.</p>
          {onlineReady ? (
            <>
              <details className="matchopts matchopts--inline">
                <summary>
                  <Icon icon={SlidersHorizontal} size={14} />
                  Opções
                  {seedText.trim() ? <span className="matchopts__peek">seed {seedText.trim()}</span> : null}
                </summary>
                <div className="matchopts__body">
                  <SeedField
                    value={seedText}
                    error={seedError}
                    onChange={(raw) => {
                      setSeedText(raw);
                      setSeedError(null);
                    }}
                  />
                </div>
              </details>
              <button className="btn-hero joincard__cta" onClick={() => void createRoom()} disabled={creating}>
                {creating ? 'Criando…' : 'Criar sala'}
              </button>
            </>
          ) : (
            <p className="banner">Este build não tem servidor configurado — só dá pra entrar com um convite.</p>
          )}
        </section>
        <section className="joincard">
          <span className="joincard__icon">
            <Icon icon={Ticket} size={22} />
          </span>
          <h2 className="joincard__title">Entrar com convite</h2>
          <p className="joincard__hint">Cole o link que te mandaram. Um link de assento também serve.</p>
          <input
            className="field-input"
            value={invite}
            onChange={(e) => setInvite(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && joinInvite()}
            placeholder="cole o convite da sala"
            aria-label="Convite da sala ou link de assento"
          />
          <button className="btn-hero joincard__cta" onClick={joinInvite} disabled={!invite.trim()}>
            Entrar
          </button>
        </section>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      <details className="techdetails">
        <summary>Detalhes técnicos</summary>
        {onlineReady ? (
          <p>
            HTTP passa pelo proxy same-origin (<code>/api/edge</code>). WebSocket usa{' '}
            <a href={workerUrl} target="_blank" rel="noreferrer">
              {workerUrl}
            </a>
            . Access no Pages; no Worker use service token no proxy (ou secret se o Access do Worker foi removido).
          </p>
        ) : (
          <p>VITE_EDGE_URL não configurada neste build.</p>
        )}
      </details>
    </Frame>
  );
}
