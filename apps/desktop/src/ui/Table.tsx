/**
 * Layout: opponent on top, you on the bottom. Stack, graveyards and command
 * zones live inside the sidebar, below the card inspector — no separate
 * column for them, position (top = oponente, bottom = você) already tells
 * the zones apart so labels stay unprefixed. The event log is rare enough in
 * normal play that it hides behind a "histórico" button instead of sitting
 * on screen all the time; opening it floats a panel over the board.
 *
 * Zones are labelled and the prompt bar shouts when it is your move: the table
 * should never leave you wondering what it wants from you.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ObjectId, ObjectView } from '@mtg-runner/engine';
import type { Table as TableModel } from '../game/useTable';
import { BOT_SEAT, HUMAN_SEAT } from '../game/setup';
import { Battlefield, Command, Graveyard, Hand, Lands, PlayerBar, Stack, type InspectedCard } from './Board';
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
  const { snapshot, cardIdOf, log, error } = table;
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

      <div className="table__body" ref={bodyRef} onPointerDown={onBlockPointerDown}>
        <section className="seat seat--opponent">
          <PlayerBar view={view} seat={BOT_SEAT} side="top" />
          <div className="zone zone--hand">
            <span className="zone__label">mão</span>
            <Hand {...zones} seat={BOT_SEAT} />
          </div>
          <div className="zone zone--lands">
            <span className="zone__label">terrenos</span>
            <Lands {...zones} seat={BOT_SEAT} />
          </div>
          <div className="zone zone--field">
            <span className="zone__label">campo</span>
            <Battlefield {...zones} seat={BOT_SEAT} />
          </div>
        </section>

        <section className="seat seat--you">
          <div className="zone zone--field">
            <span className="zone__label">campo</span>
            <Battlefield {...zones} seat={HUMAN_SEAT} />
          </div>
          <div className="zone zone--lands">
            <span className="zone__label">terrenos</span>
            <Lands {...zones} seat={HUMAN_SEAT} />
          </div>
          <div className="zone zone--hand">
            <span className="zone__label">mão</span>
            <Hand {...zones} seat={HUMAN_SEAT} />
          </div>
          <PlayerBar view={view} seat={HUMAN_SEAT} side="bottom" you />
        </section>

        {interaction.block && <CombatArrows containerRef={bodyRef} block={interaction.block} drag={blockDrag} />}
      </div>

      <aside className="sidebar">
        <CardInspector inspected={inspected} />
        {aside}

        <div className="reference-zones">
          <div className="asidezone-group">
            <div className="asidezone">
              <span className="asidezone__label">cemitério</span>
              <Graveyard {...zones} seat={BOT_SEAT} />
            </div>
            <div className="asidezone">
              <span className="asidezone__label">comando</span>
              <Command {...zones} seat={BOT_SEAT} />
            </div>
          </div>

          <div className="reference-zones__stack">
            <span className="zone__label">pilha</span>
            <Stack {...zones} />
          </div>

          <div className="asidezone-group">
            <div className="asidezone">
              <span className="asidezone__label">cemitério</span>
              <Graveyard {...zones} seat={HUMAN_SEAT} />
            </div>
            <div className="asidezone">
              <span className="asidezone__label">comando</span>
              <Command {...zones} seat={HUMAN_SEAT} />
            </div>
          </div>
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
