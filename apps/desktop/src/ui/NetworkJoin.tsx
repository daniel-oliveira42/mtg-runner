import { errorMessage } from '../i18n/errors';
import { tr } from '../i18n';
/**
 * Join an online waiting room (`?room=&lobby=`, ADR-043 I2) or reconnect
 * straight to a seat with a `wss://…?seat=&token=` link. HTTP goes via
 * same-origin `/api/edge` on Pages; Access OTP still gates the Pages app
 * (and optionally the Worker via service token). LAN (`ws://ip:port`,
 * `pnpm host`) was removed in I0 (ADR-056) — online is the only transport now.
 */
import { useState } from 'react';
import type { PlayMode, Seat } from '@mtg-runner/engine';
import { edgeHttpBase, edgeWorkerUrl } from '../game/edgeBase';
import { edgeHttpError } from '../game/edgeHttp';
import { buildClientInvite, type LobbyInvite } from '../game/onlineInvite';
import type { TableSource } from '../game/useTable';
import { DoorOpen, SlidersHorizontal } from 'lucide-react';
import { InviteJoin } from './InviteJoin';
import { parseSeedInput, SeedField } from './SeedField';
import { WaitingRoom } from './WaitingRoom';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';

export function NetworkJoin({
  onJoin,
  onBack,
  initial,
  initialInvite,
  initialPlay,
  onArt,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** pre-fills the invite field after a drop (V1.2 passo 4) — same link, no retyping */
  initial?: { url: string; seat: Seat };
  /** deep link `?room=&lobby=` (I2) */
  initialInvite?: LobbyInvite | null;
  /** Explicit choice made in the online mode step. */
  initialPlay?: PlayMode;
  /** the waiting room puts your pick's commander on the stage */
  onArt?: (art: string | undefined) => void;
}) {
  const workerUrl = edgeWorkerUrl();
  const httpBase = edgeHttpBase();
  const onlineReady = Boolean(workerUrl && httpBase);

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

  const createRoom = async () => {
    if (!onlineReady) {
      setError(tr("VITE_EDGE_URL não configurada neste build."));
      return;
    }
    const seed = parseSeedInput(seedText);
    if (seed === 'invalid') {
      setSeedError(tr("Use só números, ou deixe vazia."));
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
          tr("Falha ao criar sala ({0}). Confira o proxy /api/edge (EDGE_URL + service token ou EDGE_PROXY_SECRET no Pages).", [res.status]),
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
        tr("Não alcançou o edge via /api/edge. No Pages: EDGE_URL + CF_ACCESS_CLIENT_ID/SECRET (service token) ") +
          tr("ou remova Access do Worker e use EDGE_PROXY_SECRET. Redeploy do Pages depois do env."),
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
        initialPlay={initialPlay}
        onJoin={onJoin}
        onBack={leaveRoom}
        onArt={onArt}
      />
    );
  }

  return (
    <Frame title={tr("Jogar online")} subtitle={tr("{0} · crie uma sala ou entre com convite", [initialPlay === 'table' ? 'Mesa manual' : tr("Mesa scripted")])} onBack={onBack} width="normal">
      <div className="joincards">
        <section className="joincard">
          <span className="joincard__icon">
            <Icon icon={DoorOpen} size={22} />
          </span>
          <h2 className="joincard__title">{tr("Criar sala")}</h2>
          <p className="joincard__hint">{initialPlay === 'table' ? tr("Você recebe o convite para chamar seus amigos. A mesa manual precisa de pelo menos duas pessoas.") : tr("Você recebe o convite e escolhe quantos bots completam a mesa.")}</p>
          {onlineReady ? (
            <>
              <details className="matchopts matchopts--inline">
                <summary>
                  <Icon icon={SlidersHorizontal} size={14} />{tr("Opções")}{seedText.trim() ? <span className="matchopts__peek">seed {seedText.trim()}</span> : null}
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
                {creating ? tr("Criando…") : tr("Criar sala")}
              </button>
            </>
          ) : (
            <p className="banner">{tr("Este build não tem servidor configurado — só dá pra entrar com um convite.")}</p>
          )}
        </section>
        <InviteJoin initial={initial?.url} onJoin={(parsed) => {
          setError(null);
          if (parsed.kind === 'lobby') {
            setRoom({ roomId: parsed.roomId, lobbyToken: parsed.lobby, preferSeat: parsed.seat });
          } else {
            onJoin({ mode: 'network', url: parsed.url, seat: parsed.seat });
          }
        }} />
      </div>
      {error ? <p className="banner banner--error">{errorMessage(error)}</p> : null}
      <details className="techdetails">
        <summary>{tr("Detalhes técnicos")}</summary>
        {onlineReady ? (
          <p>{tr("HTTP passa pelo proxy same-origin (")}<code>/api/edge</code>{tr("). WebSocket usa")}{' '}
            <a href={workerUrl} target="_blank" rel="noreferrer">
              {workerUrl}
            </a>{tr(". Access no Pages; no Worker use service token no proxy (ou secret se o Access do Worker foi removido).")}</p>
        ) : (
          <p>{tr("VITE_EDGE_URL não configurada neste build.")}</p>
        )}
      </details>
    </Frame>
  );
}
