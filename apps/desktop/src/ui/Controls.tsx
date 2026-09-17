/**
 * Debug controls. `god view` is `project(state, 'god')` (ADR-007): the whole
 * point is being able to ask "why didn't the bot attack?".
 *
 * Only "controle total" is a live yield knob — everything else (god view,
 * pular, velocidade, conceder, reiniciar) is occasional or debug-only, so it
 * lives behind the `TopMenu` dropdown instead of sitting in the topbar.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Table } from '../game/useTable';

const SPEEDS = [0.5, 1, 2, 4];

export function Controls({ table, onChangeDeck }: { table: Table; onChangeDeck: () => void }) {
  const { viewer, holdPriority, speed, snapshot, youSeat, mode } = table;
  const god = viewer === 'god';
  const over = !!snapshot.view?.over;
  const isNetwork = mode === 'network';

  return (
    <>
      <button
        className={holdPriority ? 'btn--picked' : ''}
        title="parar em toda janela de prioridade (controle total do Arena)"
        onClick={() => table.setHold(!holdPriority)}
      >
        controle total
      </button>
      <TopMenu>
        {/* god view is project(state, 'god') — a real network host never sends
            that to a client seat at all (it's the security boundary, ADR-021),
            so there is nothing for this to switch to over the wire. */}
        {!isNetwork && (
          <button
            className={god ? 'btn--picked' : ''}
            title="ver todas as mãos e bibliotecas (project(state, 'god'))"
            onClick={() => table.setViewer(god ? youSeat : 'god')}
          >
            god view
          </button>
        )}
        <button disabled={snapshot.queued === 0} title="pular as animações enfileiradas" onClick={table.flush}>
          {snapshot.queued > 0 ? `pular ${snapshot.queued}` : 'pular'}
        </button>
        <label className="speed" title="velocidade da fila de animação">
          <select value={speed} onChange={(e) => table.setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn--danger"
          disabled={over}
          onClick={() => table.act({ type: 'concede', seat: youSeat })}
        >
          conceder
        </button>
        <button
          disabled={over || !snapshot.view?.canDeclareLoop || !snapshot.view.players[youSeat]?.manualAllowed}
          title="encerra a partida: empate ou vitória de alguém. Só disponível quando a pilha/gatilhos já cresceram demais"
          onClick={() => table.act({ type: 'declareLoop', seat: youSeat })}
        >
          atalhar loop
        </button>
        {/* restart just rerolls a local seed — meaningless for a game a host owns */}
        {!isNetwork && <button onClick={table.restart}>reiniciar</button>}
        <button onClick={onChangeDeck}>{isNetwork ? 'sair da partida' : 'trocar deck'}</button>
      </TopMenu>
    </>
  );
}

/** Dropdown that closes on an outside click; the trigger button stays put in the topbar. */
function TopMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className="topmenu" ref={ref}>
      <button className="topmenu__btn" title="mais opções" onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {open && <div className="topmenu__panel">{children}</div>}
    </div>
  );
}
