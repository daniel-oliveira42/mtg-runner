/**
 * Join a network host: LAN (`ws://ip:port`) or an online waiting room
 * (`?room=&lobby=`, ADR-043 I2). Access OTP gates the edge hostname.
 */
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { edgeHttpError } from '../game/edgeHttp';
import { buildClientInvite, parseOnlineInvite, type LobbyInvite } from '../game/onlineInvite';
import { SEATS } from '../game/setup';
import type { TableSource } from '../game/useTable';
import { WaitingRoom } from './WaitingRoom';

const EDGE_URL =
  (import.meta.env.VITE_EDGE_URL as string | undefined)?.replace(/\/$/, '') ||
  (import.meta.env.DEV ? 'http://127.0.0.1:8787' : '');

type Tab = 'join' | 'online';

export function NetworkJoin({
  onJoin,
  onBack,
  initial,
  initialInvite,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** pre-fills the form after a drop (V1.2 passo 4) — same host+seat, no retyping */
  initial?: { address: string; seat: Seat };
  /** deep link `?room=&lobby=` (I2) */
  initialInvite?: LobbyInvite | null;
}) {
  const [tab, setTab] = useState<Tab>(EDGE_URL && (initialInvite || !initial) ? 'online' : 'join');
  const [address, setAddress] = useState(initial?.address ?? 'localhost:8787');
  const [seat, setSeat] = useState<Seat>(initial?.seat ?? SEATS[0]!);
  const [invite, setInvite] = useState('');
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

  const joinLan = () => {
    const trimmed = address.trim();
    if (!trimmed) return;
    const url = /^(ws|wss):\/\//i.test(trimmed)
      ? trimmed.includes('seat=')
        ? trimmed
        : `${trimmed}${trimmed.includes('?') ? '&' : '?'}seat=${seat}`
      : `ws://${trimmed}/?seat=${seat}`;
    const seatParam = Number(new URL(url.replace(/^ws/i, 'http')).searchParams.get('seat') ?? seat);
    onJoin({
      mode: 'network',
      url,
      seat: (Number.isInteger(seatParam) ? seatParam : seat) as Seat,
      address: trimmed,
    });
  };

  const joinParsed = (raw: string) => {
    const parsed = parseOnlineInvite(raw);
    if (!parsed) {
      setError('URL de convite inválida.');
      return;
    }
    if (parsed.kind === 'lobby') {
      if (!EDGE_URL) {
        setError('VITE_EDGE_URL não configurada neste build.');
        return;
      }
      setError(null);
      setTab('online');
      setRoom({
        roomId: parsed.roomId,
        lobbyToken: parsed.lobby,
        preferSeat: parsed.seat,
      });
      return;
    }
    onJoin({
      mode: 'network',
      url: parsed.url,
      seat: parsed.seat,
      address: raw.trim(),
    });
  };

  const joinInvite = () => {
    const trimmed = invite.trim();
    if (!trimmed) return;
    joinParsed(trimmed);
  };

  const createRoom = async () => {
    if (!EDGE_URL) {
      setError('VITE_EDGE_URL não configurada neste build.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${EDGE_URL}/rooms`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const denied = edgeHttpError(res);
      if (denied) {
        setError(denied);
        return;
      }
      if (!res.ok) {
        setError(`Falha ao criar sala (${res.status}). Confirme o Access e o deploy do edge.`);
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
        'Não alcançou o edge (rede/CORS). Abra o hostname do Worker numa aba e faça o Access; ' +
          'na app Access do edge, em CORS, ligue “Bypass options requests to origin” ' +
          '(Pages→Worker é cross-origin — OPTIONS sem cookie recebe 403). Confira VITE_EDGE_URL no build.',
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="deckpicker">
      <div className={`deckpicker__panel${room ? ' deckpicker__panel--waiting' : ''}`}>
        {room && EDGE_URL ? (
          <WaitingRoom
            edgeUrl={EDGE_URL}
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
            <div className="deckpicker__title">Conectar numa rede</div>
            {EDGE_URL ? (
              <div className="networkjoin__tabs">
                <button type="button" className={tab === 'online' ? 'btn--primary' : ''} onClick={() => setTab('online')}>
                  Online
                </button>
                <button type="button" className={tab === 'join' ? 'btn--primary' : ''} onClick={() => setTab('join')}>
                  LAN / colar URL
                </button>
              </div>
            ) : null}

            {tab === 'online' && EDGE_URL ? (
              <>
                <p className="networkjoin__hint">
                  Host Cloudflare (Access com PIN no e-mail). Abra{' '}
                  <a href={EDGE_URL} target="_blank" rel="noreferrer">
                    {EDGE_URL}
                  </a>{' '}
                  numa aba se ainda não autenticou. Ao criar ou entrar, a sala atribui um assento;
                  cada um escolhe o deck na espera. Bots só entram nos vazios ao Começar.
                </p>
                <label className="networkjoin__field">
                  Convite da sala
                  <input
                    className="networkjoin__input"
                    value={invite}
                    onChange={(e) => setInvite(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && joinInvite()}
                    placeholder="cole o convite (?room=…&lobby=…) ou um wss com token"
                  />
                </label>
                <div className="networkjoin__actions">
                  <button className="btn--primary" onClick={() => void createRoom()} disabled={creating}>
                    {creating ? 'Criando…' : 'Criar sala'}
                  </button>
                  <button onClick={joinInvite} disabled={!invite.trim()}>
                    Entrar com convite
                  </button>
                  <button onClick={onBack}>Voltar</button>
                </div>
              </>
            ) : (
              <>
                <label className="networkjoin__field">
                  Convite completo (wss) ou endereço LAN
                  <input
                    className="networkjoin__input"
                    value={invite || address}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (/^(ws|wss|http):\/\//i.test(v) || v.includes('token=') || v.includes('lobby=')) {
                        setInvite(v);
                      } else {
                        setInvite('');
                        setAddress(v);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      const raw = (invite || address).trim();
                      if (parseOnlineInvite(raw)) joinParsed(raw);
                      else joinLan();
                    }}
                    placeholder={EDGE_URL ? 'convite da sala, wss://… ou 192.168.0.5:8787' : '192.168.0.5:8787'}
                    autoFocus
                  />
                </label>
                {!invite.includes('token=') && !invite.includes('lobby=') ? (
                  <label className="networkjoin__field">
                    Assento
                    <select className="networkjoin__input" value={seat} onChange={(e) => setSeat(Number(e.target.value) as Seat)}>
                      {SEATS.map((s) => (
                        <option key={s} value={s}>
                          Assento {s}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <div className="networkjoin__actions">
                  <button
                    className="btn--primary"
                    onClick={() => {
                      const raw = (invite || address).trim();
                      if (parseOnlineInvite(raw)) joinParsed(raw);
                      else joinLan();
                    }}
                    disabled={!(invite || address).trim()}
                  >
                    Conectar
                  </button>
                  <button onClick={onBack}>Voltar</button>
                </div>
              </>
            )}
          </>
        )}
        {error && !room ? <div className="networkjoin__error">{error}</div> : null}
      </div>
    </main>
  );
}
