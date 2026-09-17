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

/** Classic Magic table banter — one quip per visit to the landing. */
const LANDING_QUIPS = [
  'Stax é pra gente malvada',
  'Mono blue não entra',
  'Não era bracket 4?',
  '1 land no mulligan é o suficiente',
  'Land destruction builds character',
  'Vamo fazer um acordo...',
  'É só um Sol Ring, pessoal',
  'Counterspell é sujeito a paulada',
  'Isso gera trigger?',
  'Board wipe só pra garantir',
  'Minha mana base é um ato de fé',
  'Combo no turno 3? Sem querer',
  'Política: você não me ataca, eu não te mato',
  'Grave é extensão da mão',
  'Quem joga azul não tem amigos, tem alvos',
] as const;

function pickQuip(): string {
  return LANDING_QUIPS[Math.floor(Math.random() * LANDING_QUIPS.length)]!;
}

export function Lobby({
  onSource,
  initialNetwork,
  onReport,
  skipInvite,
}: {
  onSource: (source: TableSource) => void;
  /** last host+seat this client used (V1.2 passo 4) — lets a rejoin skip retyping the address */
  initialNetwork?: { address: string; seat: Seat };
  onReport: (opts?: { what?: string; kind?: ReportKind }) => void;
  /** leaving a table must not auto-rejoin via `?room=&lobby=` still in the URL */
  skipInvite?: boolean;
}) {
  const [invite] = useState(() => (typeof window === 'undefined' ? null : parseLocationInvite(window.location.href)));
  const [screen, setScreen] = useState<Screen>(invite && !skipInvite ? 'network' : 'choose');
  const [quip] = useState(pickQuip);

  if (screen === 'solo') {
    return (
      <DeckPicker
        options={deckOptions()}
        onPick={(yourDeckIndex, firstPlayer, seed) => onSource({ mode: 'solo', yourDeckIndex, firstPlayer, seed })}
        onBack={() => setScreen('choose')}
      />
    );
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
    <main className="landing">
      <div className="landing__glow" aria-hidden />
      <div className="landing__content">
        <h1 className="landing__brand">Mesão</h1>
        <p className="landing__quip">"{quip}"</p>
        <div className="landing__actions">
          <button type="button" className="landing__cta" onClick={() => setScreen('solo')}>
            Jogar sozinho
          </button>
          <button type="button" className="landing__cta" onClick={() => setScreen('network')}>
            Jogar online
          </button>
          <button type="button" className="landing__feedback" onClick={() => onReport({ kind: 'sugestão' })}>
            Enviar feedback
          </button>
        </div>
      </div>
    </main>
  );
}
