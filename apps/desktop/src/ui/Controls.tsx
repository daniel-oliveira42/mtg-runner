/**
 * Debug controls. `god view` is `project(state, 'god')` (ADR-007): the whole
 * point is being able to ask "why didn't the bot attack?".
 */
import type { PlayerView } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { HUMAN_SEAT } from '../game/setup';

const SPEEDS = [0.5, 1, 2, 4];

export function Controls({ table }: { table: Table }) {
  const { viewer, holdPriority, speed, snapshot } = table;
  const god = viewer === 'god';
  const over = !!snapshot.view?.over;

  return (
    <>
      <button
        className={god ? 'btn--picked' : ''}
        title="ver todas as mãos e bibliotecas (project(state, 'god'))"
        onClick={() => table.setViewer(god ? HUMAN_SEAT : 'god')}
      >
        god view
      </button>
      <button
        className={holdPriority ? 'btn--picked' : ''}
        title="parar em todo passo em vez de auto-passar as janelas vazias"
        onClick={() => table.setHold(!holdPriority)}
      >
        segurar prioridade
      </button>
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
        onClick={() => table.act({ type: 'concede', seat: HUMAN_SEAT })}
      >
        conceder
      </button>
      <button onClick={table.restart}>reiniciar</button>
    </>
  );
}

/** God view shows the other seat's hidden zones; without it there is nothing to add. */
export function GodPanel({ view }: { view: PlayerView }) {
  if (view.viewer !== 'god') return null;
  const revealed = view.zones.flatMap((z, seat) =>
    z.libraryRevealed.slice(0, 3).map((r) => ({ seat, index: r.index, name: r.card.name })),
  );
  return (
    <div className="godpanel">
      <div className="godpanel__title">god view</div>
      {view.zones.map((z, seat) => (
        <div key={seat} className="godpanel__seat">
          <b>{view.players[seat]?.name}</b>
          <div className="godpanel__hand">
            mão: {z.hand.map((c) => ('hidden' in c ? '?' : c.name)).join(', ') || '—'}
          </div>
        </div>
      ))}
      {revealed.length > 0 && (
        <div className="godpanel__seat">
          <b>topo das bibliotecas</b>
          {revealed.map((r) => (
            <div key={`${r.seat}-${r.index}`} className="godpanel__hand">
              {view.players[r.seat]?.name} [{r.index}] {r.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
