import { tr } from '../i18n';
import { useState } from 'react';
import type { Action, PlayerView } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { canLookLibrary, lookCount } from './manualLibrary';

/** The same library actions are offered by the zone chip and the manual kit. */
export function LibraryControls({ table, view, onClose }: { table: Table; view: PlayerView; onClose: () => void }) {
  const you = table.youSeat;
  const [count, setCount] = useState(1);
  const size = view.zones[you]?.librarySize ?? 0;
  const allowed = canLookLibrary(view, you, table.connected);
  const topCount = lookCount(count, size);
  const once = (action: Action) => {
    if (!allowed) return;
    table.act(action);
    onClose();
  };

  return (
    <fieldset className="manual library-controls" disabled={!allowed}>
      {size === 0 && <p className="sheet__empty">{tr("Seu grimório está vazio")}</p>}
      <div className="manual__row">
        <button data-tutorial="library-look" type="button" disabled={size === 0} onClick={() => once({ type: 'manual.lookLibrary', seat: you })}>{tr("Ver grimório inteiro")}</button>
        <button data-tutorial="library-search" type="button" onClick={() => once({ type: 'manual.searchLibrary', seat: you })} title={tr("ver sua biblioteca inteira e tirar cartas dela")}>{tr("Buscar")}</button>
        <button data-tutorial="library-shuffle" type="button" onClick={() => once({ type: 'manual.shuffle', seat: you, player: you })}>{tr("Embaralhar")}</button>
      </div>
      <div className="manual__row">
        <span className="manual__stepper">
          <button type="button" aria-label={tr("menos cartas")} disabled={count <= 1} onClick={() => setCount(Math.max(1, count - 1))}>−</button>
          <b>{count}</b>
          <button type="button" aria-label={tr("mais cartas")} disabled={count >= 20} onClick={() => setCount(Math.min(20, count + 1))}>+</button>
          <span>{tr("cartas")}</span>
        </span>
      </div>
      <div className="manual__row">
        <button type="button" disabled={size === 0} onClick={() => once({ type: 'manual.lookTop', seat: you, count: topCount })} title={tr("olhar, vidência, vigiar: você decide para onde vai cada carta")}>{tr("Olhar")}{' '}{topCount}{' '}{tr("do topo")}</button>
        <button type="button" onClick={() => once({ type: 'manual.revealTop', seat: you, count })}>{tr("Revelar")}{' '}{count}</button>
        <button type="button" onClick={() => once({ type: 'manual.mill', seat: you, player: you, count })}>{tr("Moer")}{' '}{count}</button>
        <button data-tutorial="library-draw" type="button" onClick={() => once({ type: 'manual.draw', seat: you, player: you, count })}>{tr("Comprar")}{' '}{count}</button>
      </div>
    </fieldset>
  );
}
