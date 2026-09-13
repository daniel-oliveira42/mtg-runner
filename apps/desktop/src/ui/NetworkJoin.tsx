/**
 * Joins a real host over WebSocket (V1.2 passo 3c-ii): hostServer.ts assigns
 * a seat by query string (`?seat=<n>`) — this form is what builds that URL,
 * until a real lobby protocol (passo 4+) replaces "type in the address and
 * pick a seat" with something the host negotiates.
 */
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { SEATS } from '../game/setup';
import type { TableSource } from '../game/useTable';

export function NetworkJoin({
  onJoin,
  onBack,
  initial,
}: {
  onJoin: (source: Extract<TableSource, { mode: 'network' }>) => void;
  onBack: () => void;
  /** pre-fills the form after a drop (V1.2 passo 4) — same host+seat, no retyping */
  initial?: { address: string; seat: Seat };
}) {
  const [address, setAddress] = useState(initial?.address ?? 'localhost:8787');
  const [seat, setSeat] = useState<Seat>(initial?.seat ?? SEATS[0]!);

  const trimmed = address.trim();
  const join = () => {
    if (!trimmed) return;
    onJoin({ mode: 'network', url: `ws://${trimmed}/?seat=${seat}`, seat, address: trimmed });
  };

  return (
    <main className="deckpicker">
      <div className="deckpicker__panel">
        <div className="deckpicker__title">conectar numa rede</div>
        <label className="networkjoin__field">
          endereço de quem hospeda
          <input
            className="networkjoin__input"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && join()}
            placeholder="192.168.0.5:8787"
            autoFocus
          />
        </label>
        <label className="networkjoin__field">
          assento
          <select className="networkjoin__input" value={seat} onChange={(e) => setSeat(Number(e.target.value) as Seat)}>
            {SEATS.map((s) => (
              <option key={s} value={s}>
                assento {s}
              </option>
            ))}
          </select>
        </label>
        <div className="networkjoin__actions">
          <button className="btn--primary" onClick={join} disabled={!trimmed}>
            conectar
          </button>
          <button onClick={onBack}>voltar</button>
        </div>
      </div>
    </main>
  );
}
