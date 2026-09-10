/**
 * Layout: opponent on top, you on the bottom, the stack between the two boards.
 * Renders `snapshot.view` and nothing else — the board is always the state of
 * the event currently being animated.
 */
import type { ReactNode } from 'react';
import type { ObjectId, ObjectView } from '@mtg-runner/engine';
import type { Table as TableModel } from '../game/useTable';
import { BOT_SEAT, HUMAN_SEAT } from '../game/setup';
import { Battlefield, Hand, PlayerBar, Stack } from './Board';
import { NO_INTERACTION, type Interaction } from './interaction';
import { EventLog } from './EventLog';
import { STEP_LABEL } from './format';

export interface TableProps {
  table: TableModel;
  interaction?: Interaction;
  prompt?: ReactNode;
  controls?: ReactNode;
  aside?: ReactNode;
}

export function Table({ table, interaction = NO_INTERACTION, prompt, controls, aside }: TableProps) {
  const { snapshot, cardIdOf, log, error } = table;
  const view = snapshot.view;

  if (!view) {
    return (
      <main className="boot">
        {error ? <span className="boot__error">{error}</span> : 'embaralhando…'}
      </main>
    );
  }

  const layoutIdFor = (card: ObjectView) => `card-${card.cardId}`;
  // A hidden card has no cardId in the view, but we may have seen it move.
  const hiddenLayoutId = (objectId: ObjectId) => {
    const cardId = cardIdOf(objectId);
    return cardId !== undefined ? `card-${cardId}` : `obj-${objectId}`;
  };
  const zones = { interaction, layoutIdFor, hiddenLayoutId, view };

  return (
    <main className="table">
      <header className="topbar">
        <span className="topbar__turn">
          turno {view.turn.number} · {view.players[view.turn.active]?.name} · {STEP_LABEL[view.turn.step]}
        </span>
        {snapshot.queued > 0 && <span className="topbar__queue">{snapshot.queued} eventos na fila</span>}
        {view.over && (
          <span className="topbar__over">
            fim: {view.over.winner === null ? 'empate' : `${view.players[view.over.winner]?.name} venceu`}
          </span>
        )}
        <div className="topbar__controls">{controls}</div>
      </header>

      {error && <div className="banner banner--error">{error}</div>}

      <div className="table__body">
        <section className="seat seat--opponent">
          <PlayerBar view={view} seat={BOT_SEAT} side="top" />
          <Hand {...zones} seat={BOT_SEAT} />
          <Battlefield {...zones} seat={BOT_SEAT} />
        </section>

        <section className="middle">
          <Stack {...zones} />
        </section>

        <section className="seat seat--you">
          <Battlefield {...zones} seat={HUMAN_SEAT} />
          <Hand {...zones} seat={HUMAN_SEAT} />
          <PlayerBar view={view} seat={HUMAN_SEAT} side="bottom" />
        </section>
      </div>

      <aside className="sidebar">
        {aside}
        <EventLog log={log} view={view} />
      </aside>

      <footer className="promptbar">{prompt}</footer>
    </main>
  );
}
