/**
 * Topbar controls. Live toggles are icon buttons; rare/session actions live
 * behind the `⋯` menu. Vista/painel icons are passed from App so Table owns
 * the layout state.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleHelp, Ellipsis, FastForward, LayoutGrid, PanelRight, Pause, Settings, Zap } from 'lucide-react';
import type { Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { Icon } from './Icon';

const SPEEDS = [0.5, 1, 2, 4];

export type TableVista = { kind: 'mesa' } | { kind: 'you' } | { kind: 'focus'; seat: Seat };

export function Controls({
  table,
  onLeave,
  onRestart,
  onReport,
  manual,
  onToggleManual,
  help,
  onToggleHelp,
  settingsOpen,
  onToggleSettings,
  asideOpen,
  onToggleAside,
  vista,
  onVista,
  opponents,
}: {
  table: Table;
  onLeave: () => void;
  onRestart: () => void;
  onReport: () => void;
  manual: boolean;
  onToggleManual: () => void;
  help: boolean;
  onToggleHelp: () => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  asideOpen: boolean;
  onToggleAside: () => void;
  vista: TableVista;
  onVista: (v: TableVista) => void;
  opponents: { seat: Seat; name: string }[];
}) {
  const { viewer, holdPriority, yieldOthers, speed, snapshot, youSeat, mode } = table;
  const god = viewer === 'god';
  const over = !!snapshot.view?.over;
  const isNetwork = mode === 'network';
  const [vistaOpen, setVistaOpen] = useState(false);
  const vistaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!vistaOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (vistaRef.current && !vistaRef.current.contains(e.target as Node)) setVistaOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [vistaOpen]);

  const vistaTitle =
    vista.kind === 'mesa' ? 'vista: mesa' : vista.kind === 'you' ? 'vista: só eu' : `vista: ${opponents.find((o) => o.seat === vista.seat)?.name ?? 'foco'}`;

  return (
    <>
      <button
        type="button"
        className={`btn--icon ${holdPriority ? 'btn--picked' : ''}`}
        title="segurar prioridade — responder às próprias mágicas e parar em toda janela"
        aria-label="segurar prioridade"
        onClick={() => table.setHold(!holdPriority)}
      >
        <Icon icon={Pause} size={15} />
      </button>
      <button
        type="button"
        className={`btn--icon ${yieldOthers ? 'btn--picked' : ''}`}
        title="sempre passar no turno alheio — se der ruim, Ctrl+Z volta a fita (ADR-045)"
        aria-label="sempre passar no turno alheio"
        onClick={() => table.setYieldOthers(!yieldOthers)}
      >
        <Icon icon={FastForward} size={15} />
      </button>
      <button
        type="button"
        className={`btn--icon ${manual ? 'btn--picked' : ''}`}
        title="kit manual da mesa (o que mexe numa carta está no botão direito dela)"
        aria-label="kit manual"
        onClick={onToggleManual}
      >
        <Icon icon={Zap} size={15} />
      </button>
      <button
        type="button"
        className={`btn--icon ${help ? 'btn--picked' : ''}`}
        title="ajuda — gestos e atalhos de teclado"
        aria-label="ajuda"
        onClick={onToggleHelp}
      >
        <Icon icon={CircleHelp} size={15} />
      </button>
      <button
        type="button"
        className={`btn--icon ${settingsOpen ? 'btn--picked' : ''}`}
        title="configurações — velocidade, efeitos, playmat"
        aria-label="configurações"
        onClick={onToggleSettings}
      >
        <Icon icon={Settings} size={15} />
      </button>
      <div className="topmenu" ref={vistaRef}>
        <button
          type="button"
          className={`btn--icon ${vista.kind !== 'mesa' ? 'btn--picked' : ''}`}
          title={vistaTitle}
          aria-label={vistaTitle}
          onClick={() => setVistaOpen((o) => !o)}
        >
          <Icon icon={LayoutGrid} size={15} />
        </button>
        {vistaOpen && (
          <div className="topmenu__panel">
            <button
              type="button"
              className={vista.kind === 'mesa' ? 'btn--picked' : ''}
              onClick={() => {
                onVista({ kind: 'mesa' });
                setVistaOpen(false);
              }}
            >
              Mesa
            </button>
            <button
              type="button"
              className={vista.kind === 'you' ? 'btn--picked' : ''}
              onClick={() => {
                onVista({ kind: 'you' });
                setVistaOpen(false);
              }}
            >
              Só eu
            </button>
            {opponents.map((o) => (
              <button
                key={o.seat}
                type="button"
                className={vista.kind === 'focus' && vista.seat === o.seat ? 'btn--picked' : ''}
                onClick={() => {
                  onVista({ kind: 'focus', seat: o.seat });
                  setVistaOpen(false);
                }}
              >
                {o.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        className={`btn--icon ${asideOpen ? 'btn--picked' : ''}`}
        title={asideOpen ? 'painel — ocultar lateral' : 'painel — mostrar lateral'}
        aria-label="painel"
        onClick={onToggleAside}
      >
        <Icon icon={PanelRight} size={15} />
      </button>
      <TopMenu>
        {!isNetwork && (
          <button
            className={god ? 'btn--picked' : ''}
            title="ver todas as mãos e bibliotecas (project(state, 'god'))"
            onClick={() => table.setViewer(god ? youSeat : 'god')}
          >
            god view
          </button>
        )}
        <label className="speed" title="velocidade da fila de animação">
          <select value={speed} onChange={(e) => table.setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        <button className="btn--danger" disabled={over} onClick={() => table.act({ type: 'concede', seat: youSeat })}>
          Conceder
        </button>
        <button
          title={isNetwork ? 'nova partida para todo mundo — mesmos decks, novas mãos' : 'nova partida neste assento'}
          onClick={onRestart}
        >
          Reiniciar
        </button>
        <button title="bug, regra, UI ou sugestão — vira um relato com acompanhamento" onClick={onReport}>
          Enviar feedback
        </button>
        <button title="voltar ao lobby" onClick={onLeave}>
          Voltar ao lobby
        </button>
        <button
          disabled={over || !snapshot.view?.canDeclareLoop || !snapshot.view.players[youSeat]?.manualAllowed}
          title="encerra a partida: empate ou vitória de alguém. Só disponível quando a pilha/gatilhos já cresceram demais"
          onClick={() => table.act({ type: 'declareLoop', seat: youSeat })}
        >
          Atalhar loop
        </button>
      </TopMenu>
    </>
  );
}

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
      <button type="button" className="btn--icon topmenu__btn" title="mais opções" aria-label="mais opções" onClick={() => setOpen((o) => !o)}>
        <Icon icon={Ellipsis} size={16} />
      </button>
      {open && <div className="topmenu__panel">{children}</div>}
    </div>
  );
}
