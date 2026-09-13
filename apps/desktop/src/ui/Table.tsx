/**
 * Layout: opponents in a row on top, you on the bottom (ADR-023). The seat row
 * takes however many opponents the VIEW has, not however many `SEATS` has, so
 * a two-seat config still draws a table instead of three empty fields.
 *
 * Stack, graveyards and command zones live inside the sidebar, below the card
 * inspector — no separate column for them. With four seats those zones can no
 * longer be told apart by position, so each group is labelled with the player's
 * name. The event log is rare enough in normal play that it hides behind a
 * "histórico" button instead of sitting on screen all the time; opening it
 * floats a panel over the board.
 *
 * Zones are labelled and the prompt bar shouts when it is your move: the table
 * should never leave you wondering what it wants from you.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import type { Table as TableModel } from '../game/useTable';
import {
  Battlefield,
  Command,
  Graveyard,
  Hand,
  Lands,
  PlayerBar,
  Stack,
  type InspectedCard,
  type ZoneProps,
} from './Board';
import { CombatArrows, useBlockPointer } from './CombatArrows';
import { NO_INTERACTION, type BlockDrag, type Interaction } from './interaction';
import { CardInspector } from './CardInspector';
import { EventLog } from './EventLog';
import { STEP_LABEL } from './format';

export interface TableProps {
  table: TableModel;
  interaction?: Interaction;
  prompt?: ReactNode;
  /** true when the prompt is a decision of yours, not a "waiting…" line */
  yourMove?: boolean;
  controls?: ReactNode;
  aside?: ReactNode;
}

export function Table({ table, interaction = NO_INTERACTION, prompt, yourMove, controls, aside }: TableProps) {
  const { snapshot, cardIdOf, log, error, youSeat, mode, connected, disconnectReason } = table;
  const view = snapshot.view;
  const [inspected, setInspected] = useState<InspectedCard | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [blockDrag, setBlockDrag] = useState<BlockDrag | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onBlockDrag = useCallback((d: BlockDrag | null) => setBlockDrag(d), []);
  const { onPointerDown: onBlockPointerDown } = useBlockPointer(bodyRef, interaction.block, onBlockDrag);

  useEffect(() => {
    if (!interaction.block) setBlockDrag(null);
  }, [interaction.block]);

  if (!view) {
    return <main className="boot">{error ? <span className="boot__error">{error}</span> : 'embaralhando…'}</main>;
  }

  const layoutIdFor = (card: ObjectView) => `card-${card.cardId}`;
  // A hidden card carries no cardId, but we may have seen it move.
  const hiddenLayoutId = (objectId: ObjectId) => {
    const cardId = cardIdOf(objectId);
    return cardId !== undefined ? `card-${cardId}` : `obj-${objectId}`;
  };
  const zones = { interaction, layoutIdFor, hiddenLayoutId, view, onHoverCard: setInspected, blockDrag };
  const active = view.players[view.turn.active]?.name ?? '';
  const opponents = view.players.map((p) => p.seat).filter((seat) => seat !== youSeat);

  return (
    <main className="table">
      <header className="topbar">
        <span className="topbar__turn">
          turno {view.turn.number}
          <b>{active}</b>
          <i>{STEP_LABEL[view.turn.step]}</i>
        </span>
        {snapshot.queued > 0 && <span className="topbar__queue">{snapshot.queued} na fila</span>}
        {view.over && (
          <span className="topbar__over">
            fim — {view.over.winner === null ? 'empate' : `${view.players[view.over.winner]?.name} venceu`}
          </span>
        )}
        <div className="topbar__controls">{controls}</div>
      </header>

      {error && <div className="banner banner--error">{error}</div>}
      {mode === 'network' && !connected && (
        <div className="banner banner--warning">
          desconectado do host{disconnectReason ? ` — ${disconnectReason}` : ''} — volte ao lobby para reconectar
        </div>
      )}

      <div className="table__body" ref={bodyRef} onPointerDown={onBlockPointerDown}>
        <div className={`seats seats--${opponents.length}`}>
          {opponents.map((seat) => (
            <SeatPanel key={seat} zones={zones} view={view} seat={seat} interaction={interaction} />
          ))}
        </div>

        <SeatPanel zones={zones} view={view} seat={youSeat} interaction={interaction} you />

        {interaction.block && <CombatArrows containerRef={bodyRef} block={interaction.block} drag={blockDrag} />}
      </div>

      <aside className="sidebar">
        <CardInspector inspected={inspected} />
        {aside}

        <div className="reference-zones">
          <div className="reference-zones__stack">
            <span className="zone__label">pilha</span>
            <Stack {...zones} />
          </div>

          {[youSeat, ...opponents].map((seat) => (
            <div className="asidezone-group" key={seat}>
              <span className="asidezone-group__who">{view.players[seat]?.name}</span>
              <div className="asidezone">
                <span className="asidezone__label">cemitério</span>
                <Graveyard {...zones} seat={seat} />
              </div>
              <div className="asidezone">
                <span className="asidezone__label">comando</span>
                <Command {...zones} seat={seat} />
              </div>
            </div>
          ))}
        </div>

        <button className="history-cta" onClick={() => setHistoryOpen(true)}>
          histórico
        </button>
      </aside>

      {historyOpen && (
        <div className="history-overlay" onClick={() => setHistoryOpen(false)}>
          <div className="history-overlay__panel" onClick={(e) => e.stopPropagation()}>
            <div className="history-overlay__head">
              <span>histórico</span>
              <button onClick={() => setHistoryOpen(false)}>fechar</button>
            </div>
            <EventLog log={log} view={view} />
          </div>
        </div>
      )}

      <footer className={`promptbar ${yourMove ? 'promptbar--yours' : ''}`}>{prompt}</footer>
    </main>
  );
}

/**
 * One seat's board. Zone order mirrors the seat's side of the table: an
 * opponent's campo sits closest to the middle (where combat happens) and their
 * hand furthest away; yours is the same, upside down.
 */
function SeatPanel({
  zones,
  view,
  seat,
  interaction,
  you,
}: {
  zones: Omit<ZoneProps, 'seat'>;
  view: PlayerView;
  seat: Seat;
  interaction: Interaction;
  you?: boolean;
}) {
  const bar = <PlayerBar view={view} seat={seat} side={you ? 'bottom' : 'top'} you={you} interaction={interaction} />;
  const hand = (
    <div className="zone zone--hand">
      <span className="zone__label">mão</span>
      <Hand {...zones} seat={seat} />
    </div>
  );
  const lands = (
    <div className="zone zone--lands">
      <span className="zone__label">terrenos</span>
      <Lands {...zones} seat={seat} />
    </div>
  );
  const field = (
    <div className="zone zone--field">
      <span className="zone__label">campo</span>
      <Battlefield {...zones} seat={seat} />
    </div>
  );

  return (
    <section className={`seat ${you ? 'seat--you' : 'seat--opponent'} ${view.turn.active === seat ? 'is-active' : ''}`}>
      {you ? (
        <>
          {field}
          {lands}
          {hand}
          {bar}
        </>
      ) : (
        <>
          {bar}
          {hand}
          {lands}
          {field}
        </>
      )}
    </section>
  );
}
