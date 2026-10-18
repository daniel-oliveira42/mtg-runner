import { useState } from 'react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { useConfirmation } from './Confirmation';
import { dangerKey, dangersOf, dangerText } from './danger';

/**
 * The hand-played table never takes you out: when you reach a Commander
 * threshold it says so, and leaving is your call. "Continuar" hides it until
 * the numbers change; it goes away by itself once they drop back.
 */
export function DangerBanner({ view, seat, onConcede }: { view: PlayerView; seat: Seat; onConcede: () => void }) {
  const confirm = useConfirmation();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (view.play !== 'table' || view.over) return null;
  const ds = dangersOf(view, seat);
  const key = dangerKey(ds);
  if (ds.length === 0 || key === dismissed) return null;
  return (
    <div className="banner banner--warning banner--danger" role="alert">
      <span>{ds.map(dangerText).join(' · ')}</span>
      <span className="banner__actions">
        <button type="button" className="banner__report" onClick={async () => {
          if (await confirm({ title: tr("Sair da partida"), message: tr("Sair da partida? Os outros continuam jogando."), confirmLabel: tr("Sair da partida"), destructive: true })) onConcede();
        }}>{tr("Sair da partida")}</button>
        <button type="button" className="banner__report" onClick={() => setDismissed(key)}>{tr("Continuar")}</button>
      </span>
    </div>
  );
}
