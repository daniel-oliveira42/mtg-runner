import { errorMessage } from '../i18n/errors';
import { tr } from '../i18n';
/**
 * Join an online waiting room (`?room=&lobby=`, ADR-043 I2) or reconnect
 * straight to a seat with a `wss://…?seat=&token=` link. HTTP goes via
 * same-origin `/api/edge` on Pages; Access OTP still gates the Pages app
 * (and optionally the Worker via service token). LAN (`ws://ip:port`,
 * `pnpm host`) was removed in I0 (ADR-056) — online is the only transport now.
 */
import { useEffect, useRef, useState } from 'react';
import type { PlayMode, Seat } from '@mtg-runner/engine';
import { edgeHttpBase, edgeWorkerUrl } from '../game/edgeBase';
import { edgeHttpError } from '../game/edgeHttp';
import { buildClientInvite, clearLocationInvite, type LobbyInvite } from '../game/onlineInvite';
import type { TableSource } from '../game/useTable';
import { WaitingRoom } from './WaitingRoom';
import { loadFirstPlayerChoice } from './FirstPlayerPicker';
import { CreatingRoom } from './frontdoor/CreatingRoom';
import { Frame } from './frontdoor/Frame';

export function NetworkJoin({
  onJoin,
  onBack,
  initialInvite,
  initialPlay,
  onArt,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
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
      setError(tr("Nenhum servidor configurado."));
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${httpBase}/rooms`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        // the creator's picks open the room; from there they are the room's, the same for everyone
        body: JSON.stringify({ play: initialPlay ?? 'scripted', firstPlayer: loadFirstPlayerChoice() }),
      });
      const denied = edgeHttpError(res);
      if (denied) {
        setError(denied);
        return;
      }
      if (!res.ok) {
        setError(tr("Falha ao criar sala ({0}). Tente de novo em instantes.", [res.status]));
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
      setError(tr("Não foi possível falar com o servidor. Tente de novo em instantes."));
    } finally {
      setCreating(false);
    }
  };

  // without an invite this screen exists to create the room: the mode was picked one step before
  const created = useRef(false);
  useEffect(() => {
    if (room || created.current) return;
    created.current = true;
    void createRoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveRoom = () => {
    onArt?.(undefined);
    clearLocationInvite();
    onBack();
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

  const modeLabel = initialPlay === 'table' ? tr("Mesa manual") : tr("Mesa scripted");
  if (!error) return <CreatingRoom mode={modeLabel} onBack={onBack} />;

  return (
    <Frame title={tr("Criar sala")} subtitle={modeLabel} onBack={onBack} width="narrow">
      <p className="banner banner--error">{errorMessage(error)}</p>
      {onlineReady ? (
        <button type="button" className="btn-hero" onClick={() => void createRoom()} disabled={creating}>
          {creating ? tr("Criando…") : tr("Tentar de novo")}
        </button>
      ) : null}
    </Frame>
  );
}
