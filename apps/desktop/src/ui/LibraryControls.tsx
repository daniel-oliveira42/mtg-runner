import { tr } from '../i18n';
import { useState } from 'react';
import type { Action, PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { canLookLibrary, canLookOtherLibrary, lookCount } from './manualLibrary';
import { EditableNumber } from './EditableNumber';

/**
 * The same library actions are offered by the zone chip and the manual kit.
 * Another player's library (their chip, at the table) offers only the looks
 * a card asks for — search it, look at its top — and the cards stay theirs.
 */
export function LibraryControls({ table, view, player = table.youSeat, onClose }: { table: Table; view: PlayerView; player?: Seat; onClose: () => void }) {
  const you = table.youSeat;
  const [count, setCount] = useState(1);
  const size = view.zones[player]?.librarySize ?? 0;
  const own = player === you;
  const allowed = own ? canLookLibrary(view, you, table.connected) : canLookOtherLibrary(view, you, player, table.connected);
  const topCount = lookCount(count, size);
  const once = (action: Action) => {
    if (!allowed) return;
    table.act(action);
    onClose();
  };

  const stepper = (
    <div className="manual__row">
      <span className="manual__stepper">
        <button type="button" aria-label={tr("menos cartas")} disabled={count <= 1} onClick={() => setCount(Math.max(1, count - 1))}>−</button>
        <EditableNumber value={count} min={1} label={tr("Quantidade")}
          onCommit={(n) => setCount(Math.min(20, n))} />
        <button type="button" aria-label={tr("mais cartas")} disabled={count >= 20} onClick={() => setCount(Math.min(20, count + 1))}>+</button>
        <span>{tr("cartas")}</span>
      </span>
    </div>
  );

  if (!own) {
    const name = view.players[player]?.name ?? '';
    return (
      <fieldset className="manual library-controls" disabled={!allowed} data-library-player={player}>
        {size === 0 && <p className="sheet__empty">{tr("O grimório de {0} está vazio", [name])}</p>}
        <p className="manual__hint">{tr("Só você vê as cartas; {0} vê que você está olhando. O que você tirar continua de {0}.", [name])}</p>
        <div className="manual__row">
          <button type="button" disabled={size === 0} onClick={() => once({ type: 'manual.searchLibrary', seat: you, player })} title={tr("ver o grimório inteiro de {0} e tirar cartas dele", [name])}>{tr("Buscar no grimório de {0}", [name])}</button>
        </div>
        {stepper}
        <div className="manual__row">
          <button type="button" disabled={size === 0} onClick={() => once({ type: 'manual.lookTop', seat: you, player, count: topCount })}>{tr("Olhar {0} do topo de {1}", [topCount, name])}</button>
        </div>
      </fieldset>
    );
  }

  return (
    <fieldset className="manual library-controls" disabled={!allowed}>
      {size === 0 && <p className="sheet__empty">{tr("Seu grimório está vazio")}</p>}
      <div className="manual__row">
        <button data-tutorial="library-look" type="button" disabled={size === 0} onClick={() => once({ type: 'manual.lookLibrary', seat: you })}>{tr("Ver grimório inteiro")}</button>
        <button data-tutorial="library-search" type="button" onClick={() => once({ type: 'manual.searchLibrary', seat: you })} title={tr("ver sua biblioteca inteira e tirar cartas dela")}>{tr("Buscar")}</button>
        <button data-tutorial="library-shuffle" type="button" onClick={() => once({ type: 'manual.shuffle', seat: you, player: you })}>{tr("Embaralhar")}</button>
      </div>
      {stepper}
      <div className="manual__row">
        <button type="button" disabled={size === 0} onClick={() => once({ type: 'manual.lookTop', seat: you, count: topCount })} title={tr("olhar, vidência, vigiar: você decide para onde vai cada carta")}>{tr("Olhar")}{' '}{topCount}{' '}{tr("do topo")}</button>
        <button type="button" onClick={() => once({ type: 'manual.revealTop', seat: you, count })}>{tr("Revelar")}{' '}{count}</button>
        <button type="button" onClick={() => once({ type: 'manual.mill', seat: you, player: you, count })}>{tr("Moer")}{' '}{count}</button>
        <button data-tutorial="library-draw" type="button" onClick={() => once({ type: 'manual.draw', seat: you, player: you, count })}>{tr("Comprar")}{' '}{count}</button>
      </div>
    </fieldset>
  );
}
