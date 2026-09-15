/**
 * Front door: play solo (the existing deck picker) or connect to a friend's
 * host over the network (V1.2 passo 3c-ii) — either path ends in a
 * TableSource for useTable.ts, which doesn't care which one got it there.
 */
import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { parseLocationInvite } from '../game/onlineInvite';
import { deckOptions } from '../game/setup';
import type { TableSource } from '../game/useTable';
import type { ReportKind } from '../game/bugReport';
import { DeckPicker } from './DeckPicker';
import { NetworkJoin } from './NetworkJoin';

type Screen = 'choose' | 'solo' | 'network';

export function Lobby({
  onSource,
  initialNetwork,
  onReport,
}: {
  onSource: (source: TableSource) => void;
  /** last host+seat this client used (V1.2 passo 4) — lets a rejoin skip retyping the address */
  initialNetwork?: { address: string; seat: Seat };
  onReport: (opts?: { what?: string; kind?: ReportKind }) => void;
}) {
  const [invite] = useState(() => (typeof window === 'undefined' ? null : parseLocationInvite(window.location.href)));
  const [screen, setScreen] = useState<Screen>(invite ? 'network' : 'choose');

  if (screen === 'solo') {
    return <DeckPicker options={deckOptions()} onPick={(yourDeckIndex) => onSource({ mode: 'solo', yourDeckIndex })} />;
  }
  if (screen === 'network') {
    return (
      <NetworkJoin
        onJoin={onSource}
        onBack={() => setScreen('choose')}
        initial={initialNetwork}
        initialInvite={invite}
      />
    );
  }
  return (
    <main className="deckpicker">
      <div className="deckpicker__panel lobby__choice">
        <div className="deckpicker__title">mtg-runner</div>
        <button className="lobby__option" onClick={() => setScreen('solo')}>
          Jogar sozinho
        </button>
        <button className="lobby__option" onClick={() => setScreen('network')}>
          Conectar numa rede
        </button>
        <p className="lobby__hint">Rede: LAN local ou Online (sala de espera no edge, Access no hostname).</p>
        <button className="lobby__feedback" type="button" onClick={() => onReport({ kind: 'sugestão' })}>
          Enviar feedback
        </button>
      </div>
    </main>
  );
}
